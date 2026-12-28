// Deterministic migration: contract v1.0.0 -> v1.1.0-draft.39
// Reads the untouched v1.0 YAML and writes the v1.1 YAML. Re-runnable. No hand-edited output.
import fs from 'node:fs';
import { parse, stringify } from 'yaml';
import { annotateAuthz } from './authz-annotate.mjs';
import { annotatePublicRoutes } from './public-route-annotate.mjs';
import { uniquenessKeys } from '../../packages/shared/src/index.js';

const SRC = '03_api_contract/KPF_OpenAPI_3.1.1_Complete_Contract_v1.0.yaml';
const OUT = '03_api_contract/KPF_OpenAPI_3.1.1_Complete_Contract_v1.1.yaml';
// The v1.0 file shares some small objects between places (YAML aliases). Editing one of them would silently edit every place that
// shares it, so the parsed document is copied through JSON first: every place then owns its own object.
const d = JSON.parse(JSON.stringify(parse(fs.readFileSync(SRC, 'utf8'))));
const S = d.components.schemas;
const log = [];
const note = (m) => log.push(m);
const ref = (n) => ({ $ref: `#/components/schemas/${n}` });
const must = (c, m) => {
  if (!c) throw new Error('migration precondition failed: ' + m);
};

d.info.version = '1.1.0-draft.115';

// ---------------------------------------------------------------- defect fixes (spec section 4)
// stock-count submit DTO
S.StockCountSubmitRequest = {
  type: 'object',
  required: ['expectedVersion'],
  properties: { expectedVersion: { type: 'integer', minimum: 1 }, note: { type: 'string', maxLength: 500 } },
  additionalProperties: false,
};
d.paths['/admin/inventory/stock-counts/{id}/submit'].post.requestBody.content['application/json'].schema = ref('StockCountSubmitRequest');
note('D01 StockCountSubmitRequest replaces OnboardingSubmitRequest on stock-count submit');

// OrderActionRequest -> resource-specific DTOs
const ev = { type: 'integer', minimum: 1 };
const reasonReq = { type: 'string', minLength: 3, maxLength: 500 };
const mk = (req, extra = {}) => ({
  type: 'object',
  required: req,
  properties: { expectedVersion: { ...ev }, ...extra },
  additionalProperties: false,
});
const notes = { type: 'string', maxLength: 500 };
Object.assign(S, {
  UserStatusChangeRequest: mk(['reason', 'expectedVersion'], { reason: { ...reasonReq } }),
  CatalogueLifecycleRequest: mk(['expectedVersion'], { reason: { ...reasonReq } }),
  InventoryAdjustmentApprovalRequest: mk(['expectedVersion'], { note: { ...notes } }),
  StockCountReconcileRequest: mk(['expectedVersion'], { note: { ...notes } }),
  CustomerOrderCancelRequest: mk(['reason', 'expectedVersion'], { reason: { ...reasonReq } }),
  OrderApproveRequest: mk(['expectedVersion'], { notes: { ...notes } }),
  OrderRepriceRequest: mk(['reason', 'expectedVersion'], { reason: { ...reasonReq }, notes: { ...notes } }),
  OrderTransitionRequest: mk(['expectedVersion'], { notes: { ...notes } }),
  OrderHoldRequest: mk(['reason', 'expectedVersion'], { reason: { ...reasonReq } }),
  PaymentReconcileRequest: mk(['expectedVersion'], { note: { ...notes } }),
  AdLifecycleRequest: mk(['expectedVersion'], { reason: { ...reasonReq } }),
  CmsRestoreRequest: mk(['versionId', 'expectedVersion'], { versionId: { type: 'string', minLength: 1 }, reason: { ...reasonReq } }),
});
const actionMap = {
  post_admin_users_id_deactivate: 'UserStatusChangeRequest',
  post_admin_users_id_reactivate: 'UserStatusChangeRequest',
  post_admin_catalogue_products_id_unpublish: 'CatalogueLifecycleRequest',
  post_admin_catalogue_products_id_archive: 'CatalogueLifecycleRequest',
  post_admin_catalogue_categories_id_archive: 'CatalogueLifecycleRequest',
  post_admin_inventory_adjustments_id_approve: 'InventoryAdjustmentApprovalRequest',
  post_admin_inventory_stock_counts_id_reconcile: 'StockCountReconcileRequest',
  post_orders_id_cancel: 'CustomerOrderCancelRequest',
  post_admin_orders_id_approve: 'OrderApproveRequest',
  post_admin_orders_id_reprice: 'OrderRepriceRequest',
  post_admin_orders_id_ready_for_pickup: 'OrderTransitionRequest',
  post_admin_orders_id_collected: 'OrderTransitionRequest',
  post_admin_orders_id_complete: 'OrderTransitionRequest',
  post_admin_orders_id_processing: 'OrderTransitionRequest',
  post_admin_orders_id_hold: 'OrderHoldRequest',
  post_admin_payments_id_reconcile: 'PaymentReconcileRequest',
  post_admin_ads_id_pause: 'AdLifecycleRequest',
  post_admin_ads_id_archive: 'AdLifecycleRequest',
  post_admin_cms_key_restore: 'CmsRestoreRequest',
};
let swapped = 0;
for (const item of Object.values(d.paths))
  for (const op of Object.values(item)) {
    const t = actionMap[op.operationId];
    if (t) {
      must(op.requestBody.content['application/json'].schema.$ref.endsWith('OrderActionRequest'), op.operationId);
      op.requestBody.content['application/json'].schema = ref(t);
      swapped++;
    }
  }
must(swapped === 19, `expected 19 OrderActionRequest swaps, got ${swapped}`);
delete S.OrderActionRequest;
note(
  'D02 OrderActionRequest removed; 19 operations use resource-specific DTOs (BREAKING). CMS restore previously had no way to name the version; versionId added',
);

// product create must not carry list filters
const pc = d.paths['/admin/catalogue/products'].post;
pc.parameters = pc.parameters.filter((p) => !(p.in === 'query'));
must(pc.parameters.length === 1, 'product create params');
note('D03 query parameters removed from product create');

// registration: businessName mandatory (PRD G-04). Mobile numbers are Indian only: owner 2026-12-08 17:57 IST (D-0086), 10 digits with an
// optional +91. This reverses the v1.1 draft.1..7 rule "no country restriction" (which had itself replaced the v1.0 pattern ^\+91[0-9]{10}$).
S.CustomerRegistrationRequest.required.push('businessName');
const phone = {
  type: 'string',
  pattern: uniquenessKeys.MOBILE_PATTERN,
  description:
    'Indian mobile number only (owner 2026-12-08 17:57 IST): 10 digits, optionally written with +91 in front. No spaces or dashes. Numbers are compared on the 10 digits.',
};
// The main mobile must not belong to another account (PRD 7.4; owner 17:46 IST). The alternate mobile is NOT compared with any other account (owner 17:57 IST, D-0087).
const mainPhone = { ...phone, description: `${phone.description} It must not already belong to another account.` };
const altPhone = {
  ...phone,
  description: `${phone.description} Optional. Not compared with any other account (owner 2026-12-08 17:57 IST).`,
};
S.CustomerRegistrationRequest.properties.mobile = { ...mainPhone };
S.CustomerRegistrationRequest.properties.alternateMobile = { ...altPhone };
S.AddressInput.properties.contactMobile = { ...phone };
// Input schemas that took any string until now get the same Indian-only pattern, so one rule holds for every mobile number sent to the API.
for (const [schema, field, def] of [
  ['CustomerProfilePatch', 'alternateMobile', altPhone],
  ['AddressPatchRequest', 'contactMobile', phone],
  ['UserCreateRequest', 'mobile', mainPhone],
  ['UserPatchRequest', 'mobile', mainPhone],
]) {
  must(S[schema]?.properties?.[field]?.type === 'string', `${schema}.${field} exists as a plain string`);
  S[schema].properties[field] = { ...def };
}
note(
  'D04 businessName required for all customer types (PRD G-04 says Mandatory; spec said conditional, PRD wins) ; D16 revisited: mobile pattern is Indian only, 10 digits with optional +91 (owner 17:57 IST, D-0086)',
);

// cash
S.CashDecisionRequest.properties.reason = { type: 'string', minLength: 3, maxLength: 1000 };
S.CashDecisionRequest.if = { properties: { decision: { const: 'REJECT' } }, required: ['decision'] };
S.CashDecisionRequest.then = { required: ['reason'] };
S.CashCollectionRequest.properties.note = { type: 'string', maxLength: 500 };
note('D05 cash reject requires reason; D06 cash request note added');
// counter cash entered by Super Admin needs no approval (owner 2026-12-08, D-0066). Customer in-app confirmation still applies.
S.CashApprovalMode = {
  type: 'string',
  enum: ['APPROVER_REQUIRED', 'WAIVED_SUPER_ADMIN_COUNTER'],
  description: 'WAIVED_SUPER_ADMIN_COUNTER: counter cash entered by Super Admin; no approval step, recorded in the audit event.',
};
S.CashCollectionResource.properties.approvalMode = { $ref: '#/components/schemas/CashApprovalMode' };
{
  const cashCreate = d.paths['/admin/cash-collections'].post;
  cashCreate.description +=
    ' When the caller is Super Admin the collection is counter cash received at the farm: the approval step is waived (owner decision 2026-12-08). The customer in-app confirmation still applies; once confirmed the status becomes APPROVED with approvalMode WAIVED_SUPER_ADMIN_COUNTER and the audit event records the waiver. For every other collector the flow is unchanged and nobody approves their own request.';
}
note('D19 cash: counter cash entered by Super Admin needs no approval (CashApprovalMode, owner 2026-12-08)');

// OPEN-13 (owner 2026-12-08 17:08 IST): counter cash is checked against cash banked by the Super Admin typing the bank transaction number.
S.CashReconciliationStatus = {
  type: 'string',
  enum: ['NOT_APPLICABLE', 'AWAITING_BANK_NUMBER', 'BANK_NUMBER_RECORDED'],
  description:
    'Server-derived. NOT_APPLICABLE: not counter cash entered by Super Admin. AWAITING_BANK_NUMBER: counter cash, approved, no bank transaction number yet. BANK_NUMBER_RECORDED: Super Admin has typed one. The number is a manual record; the system does not check it against the bank.',
};
Object.assign(S.CashCollectionResource.properties, {
  reconciliationStatus: { $ref: '#/components/schemas/CashReconciliationStatus' },
  bankTransactionNumber: {
    type: 'string',
    minLength: 4,
    maxLength: 64,
    description:
      'Bank transaction number typed by Super Admin for counter cash (owner 2026-12-08). Returned to Super Admin, General Manager and Assistant Manager only; never to Marketing. Not verified against any bank record.',
  },
  bankNumberRecordedAt: { type: 'string', format: 'date-time' },
  bankNumberRecordedBy: { $ref: '#/components/schemas/ActorResource' },
});
{
  const list = d.paths['/admin/cash-collections'].get;
  list.parameters = [
    ...(list.parameters || []),
    {
      name: 'reconciliationStatus',
      in: 'query',
      required: false,
      schema: { $ref: '#/components/schemas/CashReconciliationStatus' },
      description: 'Use AWAITING_BANK_NUMBER to list counter cash that has no bank transaction number yet.',
    },
  ];
}
note('D20 cash: bank transaction number recorded by Super Admin against counter cash (owner 2026-12-08 17:08 IST, OPEN-13)');

// settings: partial only
S.SettingsPatchRequest.properties.value = {
  type: 'object',
  minProperties: 1,
  additionalProperties: true,
  'x-open-item': 'Typed discriminated config schemas per settings key are NOT yet defined (needs settings key inventory).',
};
note('D07 PARTIAL: settings value is now an object (was untyped); per-key typed schemas still open');

delete S.PlaceOrderRequest.properties.customerNote;
note('D08 customerNote removed (PRD G-23)');

// financial export
S.ExportRequest.properties.format = { type: 'string', enum: ['XLSX'], default: 'XLSX' };
d.paths['/admin/exports'].post['x-required-roles'] = ['SUPER_ADMIN'];
note('D09 exports XLSX only, Super Admin only');

// enums
S.OrderStatus.enum = S.OrderStatus.enum.filter((x) => x !== 'PARTIALLY_FULFILLED');
S.OrderStatus.enum.splice(S.OrderStatus.enum.indexOf('PROCESSING') + 1, 0, 'ON_HOLD', 'STOCK_EXCEPTION');
S.OrderStatus.description +=
  ' ON_HOLD and STOCK_EXCEPTION added in v1.1. Partial fulfilment is a line-level outcome, not a top-level state.';
S.AccountStatus.enum = ['DRAFT', 'PENDING_EMAIL_VERIFICATION', 'PENDING_APPROVAL', 'ACTIVE', 'REJECTED', 'SUSPENDED', 'DEACTIVATED'];
S.AccountStatus.description =
  'Account lifecycle. Deletion is a separate controlled workflow (POST /admin/users/{id}/delete), not a status value.';
note('D10 OrderStatus and D11 AccountStatus updated (BREAKING: DELETED and PARTIALLY_FULFILLED removed)');
S.TicketResource.properties.status = {
  type: 'string',
  minLength: 1,
  maxLength: 50,
  description: 'Value from the currently published ticket configuration. Not a fixed enum.',
};
note('D12 ticket status no longer a fixed enum');
S.PriceRuleRequest.required = S.PriceRuleRequest.required.filter((x) => !['pricingClassId', 'taxInclusive'].includes(x));
for (const n of ['PriceRuleRequest', 'PriceRuleResource']) {
  delete S[n].properties.taxInclusive;
  delete S[n].properties.gstRateBps;
  if (S[n].required)
    S[n].required = S[n].required.filter((x) => !['taxInclusive', 'gstRateBps', ...(n === 'PriceRuleRequest' ? [] : [])].includes(x));
}
for (const n of ['ProductMutationRequest', 'ProductResource']) {
  delete S[n].properties.taxInclusive;
  if (S[n].required) S[n].required = S[n].required.filter((x) => x !== 'taxInclusive');
}
if (S.PriceRuleResource.required) S.PriceRuleResource.required = S.PriceRuleResource.required.filter((x) => x !== 'pricingClassId');
note(
  'D13 pricingClassId optional; D14 taxInclusive removed everywhere (GST-inclusive invariant); gstRateBps lives on product/tax config and on immutable quote/order snapshots only',
);
S.ActualQuantityRequest.properties.measurementSource.enum = ['MANUAL'];
note('D15 WEIGHING_SCALE removed');

// customer catalogue GETs were secured with the admin cookie only; customers use bearer tokens.
// Owner answer Q-11 (2026-12-08, revised): adminSession is NOT removed from the six customer operations (these four plus the
// two upload operations, which keep their v1.0 [bearerAuth, adminSession]). The owner did not define what a management user
// receives from them, so the engine denies management principals there (WRONG_PRINCIPAL) until that is defined (D-0060).
for (const p of ['/catalogue/categories', '/catalogue/products', '/catalogue/products/{id}', '/catalogue/products/{id}/price']) {
  must(JSON.stringify(d.paths[p].get.security) === '[{"adminSession":[]}]', p + ' security');
  d.paths[p].get.security = [{ bearerAuth: [] }, { adminSession: [] }];
}
note('D17 NEW DEFECT FOUND: customer catalogue GETs accepted only the admin session cookie; now bearer (customer) or admin session');
// D-0067: the owner asked me to define what a management session receives from these six operations (2026-12-08).
const mgmtText = {
  catalogue:
    ' Management sessions (adminSession) receive the customer view only: published content effective now, no drafts, no stock numbers and no customer-specific data. Allowed for roles that can read the catalogue (x-authz-management). Use /admin/catalogue/... to see or change drafts.',
  price:
    ' Management sessions (adminSession) get a BASE PRICE PREVIEW: previewCustomerType and previewPin are both required, and the answer is the base price for that user type and PIN only, never a coupon, customer benefit, cart or order figure. Allowed for roles that can read base prices (x-authz-management). A customer session must not send either preview parameter (400).',
  intents:
    ' Management sessions (adminSession) follow the same rules as POST /admin/assets/upload-intents: the role must hold the create right of the purpose function (x-authz-purpose-functions). Customers may only use PROFILE_IMAGE and TICKET_ATTACHMENT.',
  complete:
    ' Management sessions (adminSession) may complete only an upload they started themselves, and only while their role may still upload for that purpose.',
};
for (const p of ['/catalogue/categories', '/catalogue/products', '/catalogue/products/{id}'])
  d.paths[p].get.description += mgmtText.catalogue;
d.paths['/catalogue/products/{id}/price'].get.description += mgmtText.price;
d.paths['/catalogue/products/{id}/price'].get.parameters.push(
  {
    name: 'previewCustomerType',
    in: 'query',
    required: false,
    description: 'Management preview only. Required for a management session; a customer session must not send it.',
    schema: { $ref: '#/components/schemas/CustomerType' },
  },
  {
    name: 'previewPin',
    in: 'query',
    required: false,
    description: 'Management preview only. Six-digit PIN code, required for a management session; a customer session must not send it.',
    schema: { type: 'string', pattern: '^[0-9]{6}$' },
  },
);
d.paths['/assets/upload-intents'].post.description += mgmtText.intents;
d.paths['/assets/{id}/complete'].post.description += mgmtText.complete;
// D-0072 / OPEN-12 (owner confirmed the reading 2026-12-08 16:42 IST): the customer price quote takes the customer's own selection, which comes
// from PRD 7.5 (the order stores the selected type; an order is only for a saved address) and 10.1 (product x variant x type x PIN x class/slab).
// Super Admin defines in the web application which variants, units, types and addresses/PINs exist; the customer only picks among them.
// The customer never sends a PIN: the PIN comes from the saved address, so a customer cannot probe prices for PIN codes outside their addresses.
{
  const q = d.paths['/catalogue/products/{id}/price'].get;
  const dec = { type: 'string', pattern: '^\\d+(\\.\\d+)?$' };
  q.parameters.push(
    {
      name: 'variantId',
      in: 'query',
      required: false,
      description:
        'Variant of the product. Required when the product has variants. Must be a variant Super Admin has configured for the product.',
      schema: { type: 'string', minLength: 1 },
    },
    {
      name: 'quantity',
      in: 'query',
      required: false,
      description:
        'Quantity as a decimal string in unitCode. Required for a customer session; optional for a management preview (needed only when a quantity slab applies).',
      schema: { ...dec },
    },
    {
      name: 'unitCode',
      in: 'query',
      required: false,
      description:
        'Unit of the quantity. Required for a customer session; must be a unit Super Admin has configured for the product or variant.',
      schema: { type: 'string', minLength: 1 },
    },
    {
      name: 'addressId',
      in: 'query',
      required: false,
      description:
        "One of the calling customer's saved addresses. Required for a customer session. The PIN code of this address selects the price (PRD 7.5). An address that is not the caller's is answered as not found. A management session must not send it (400).",
      schema: { type: 'string', minLength: 1 },
    },
    {
      name: 'customerType',
      in: 'query',
      required: false,
      description:
        "The customer type to price for. Required for a customer session and must be one of the account's approved types (PRD 7.5); any other value is refused (403). A management session must not send it (400); it uses previewCustomerType.",
      schema: { $ref: '#/components/schemas/CustomerType' },
    },
  );
  q.responses['200'].content['application/json'].schema = { $ref: '#/components/schemas/PriceQuoteResourceEnvelope' };
  q.description +=
    ' Customer session: send quantity, unitCode, addressId and customerType (and variantId when the product has variants); the server prices for that approved type and the PIN of that saved address, applies the pricing class or quantity slab, and returns the price quote for this customer only. A customer must not send previewCustomerType or previewPin. If no price is configured for the combination the server returns 409 with no price fields (the app shows Contact Us); an assumed or fallback price is never returned (PRD 9.3). The response is the price quote (PriceQuoteResource), not the product.';
}
note(
  'D18 FIXED (owner confirmed 2026-12-08 16:42 IST): customer price quote now takes variantId, quantity, unitCode, addressId and customerType; response is PriceQuoteResourceEnvelope (was ProductResourceEnvelope); management preview may also send variantId, quantity and unitCode; no-price case is 409 (my mapping, D-0076)',
);
note(
  'M-Q11 owner asked 2026-12-08 to define management behaviour on the six dual-auth operations; defined in D-0067 (preview, same upload rules)',
);
// admin onboarding submit: staff must not submit or consent
const adminSubmit = d.paths['/admin/onboarding/drafts/{id}/submit'].post;
adminSubmit.deprecated = true;
adminSubmit.description =
  "DEPRECATED in v1.1. Staff cannot confirm consent or submit on a customer's behalf (PRD 7.3). Replaced by POST /handoff/submit performed by the customer. Kept only so v1.0 clients fail visibly; the server must reject it for staff roles.";
note('N00 admin onboarding submit deprecated (BREAKING intent)');

// ---------------------------------------------------------------- helpers for new operations
const conflict = d.paths['/admin/cash-collections/{id}/reject'].post.responses['412'];
const errs = (ifMatch, extra = []) => {
  const r = {
    400: { $ref: '#/components/responses/BadRequest' },
    401: { $ref: '#/components/responses/Unauthorized' },
    403: { $ref: '#/components/responses/Forbidden' },
    404: { $ref: '#/components/responses/NotFound' },
    409: { $ref: '#/components/responses/Conflict' },
  };
  if (ifMatch) {
    r[412] = conflict;
    r[428] = { $ref: '#/components/responses/PreconditionRequired' };
  }
  r[422] = { $ref: '#/components/responses/ValidationError' };
  r[429] = { $ref: '#/components/responses/RateLimited' };
  for (const c of extra) r[c] = c === 412 ? conflict : { $ref: `#/components/responses/${{ 410: 'Gone', 423: 'Locked' }[c]}` };
  r[500] = { $ref: '#/components/responses/InternalError' };
  return Object.fromEntries(Object.entries(r).sort((a, b) => a[0] - b[0]));
};
const envelope = (n) => {
  if (!S[n + 'Envelope'])
    S[n + 'Envelope'] = {
      type: 'object',
      required: ['data', 'requestId'],
      properties: { data: ref(n), requestId: { type: 'string' } },
      additionalProperties: false,
    };
};
const pageEnvelope = (n) => {
  if (!S[n + 'PageEnvelope'])
    S[n + 'PageEnvelope'] = {
      type: 'object',
      required: ['items', 'requestId'],
      properties: { items: { type: 'array', items: ref(n) }, nextCursor: { type: ['string', 'null'] }, requestId: { type: 'string' } },
      additionalProperties: false,
    };
};
const idParam = (name = 'id') => ({ name, in: 'path', required: true, schema: { type: 'string', minLength: 1 } });
const page = [
  { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 25 } },
  { name: 'cursor', in: 'query', required: false, schema: { type: 'string' } },
];
const added = [];
const SEC = { cust: [{ bearerAuth: [] }], admin: [{ adminSession: [] }], pub: [], handoff: [{ handoffSession: [] }] };
d.components.securitySchemes.handoffSession = {
  type: 'http',
  scheme: 'bearer',
  description:
    'Short-lived opaque token issued by POST /handoff/redeem. Bound to exactly one onboarding draft. Never logged. Not a login session.',
};
const add = ({
  method,
  path,
  id,
  tag,
  summary,
  desc,
  sec,
  req,
  res,
  status = '200',
  list,
  ifMatch,
  roles,
  params = [],
  q = [],
  extraErr = [],
  scope,
}) => {
  if (!scope && sec === 'handoff') scope = 'handoff-session-bound';
  must(!(d.paths[path] && d.paths[path][method]), `duplicate ${method} ${path}`);
  const op = {
    tags: [tag],
    operationId: id,
    summary,
    description: desc,
    responses: {
      [status]: {
        description: list
          ? 'Filtered, permission-scoped page.'
          : 'Operation completed. Response contains only fields visible to the authenticated principal.',
        ...(res ? { content: { 'application/json': { schema: ref(list ? res + 'PageEnvelope' : res + 'Envelope') } } } : {}),
      },
      ...errs(ifMatch, extraErr),
    },
    security: SEC[sec],
  };
  if (status === '204') delete op.responses[status].content;
  const ps = [...params.map(idParam), ...q, ...(list ? page : [])];
  if (sec === 'admin' && method !== 'get') ps.push({ $ref: '#/components/parameters/CsrfToken' });
  if (ps.length) op.parameters = ps;
  if (req) op.requestBody = { required: true, content: { 'application/json': { schema: ref(req) } } };
  if (roles) op['x-required-roles'] = roles;
  if (scope) op['x-record-scope'] = scope;
  (d.paths[path] ||= {})[method] = op;
  added.push(id);
};
const defs = (o) => {
  for (const [k, v] of Object.entries(o)) S[k] = v;
};
const str = (max = 200, min) => ({ type: 'string', ...(min ? { minLength: min } : {}), maxLength: max });
const dt = { type: 'string', format: 'date-time' };
const SA = ['SUPER_ADMIN'],
  SAGM = ['SUPER_ADMIN', 'GENERAL_MANAGER'],
  SAGMAM = ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER'],
  ALL4 = ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING'];

// ---------------------------------------------------------------- 1. customer hand-off
defs({
  HandoffRedeemRequest: {
    type: 'object',
    required: ['token'],
    properties: { token: { type: 'string', minLength: 20, maxLength: 256, writeOnly: true } },
    additionalProperties: false,
  },
  HandoffDraftResource: {
    type: 'object',
    required: ['id', 'status', 'version', 'expiresAt', 'emailVerified'],
    properties: {
      id: { type: 'string' },
      status: { type: 'string', enum: ['DRAFT', 'SUBMITTED'] },
      version: { ...ev },
      expiresAt: { ...dt },
      emailVerified: { type: 'boolean' },
      fullName: { type: 'string' },
      mobile: { type: 'string' },
      alternateMobile: { type: 'string' },
      email: { type: 'string', format: 'email' },
      businessName: { type: 'string' },
      customerTypesRequested: { type: 'array', items: ref('CustomerType') },
      address: ref('AddressInput'),
      gstin: { type: 'string' },
      profileImageAssetId: { type: 'string' },
      additionalInformation: { type: 'string' },
    },
    additionalProperties: false,
  },
  HandoffSessionResource: {
    type: 'object',
    required: ['sessionToken', 'expiresAt', 'draft'],
    properties: {
      sessionToken: { type: 'string', description: 'Returned once. Must not be logged.' },
      expiresAt: { ...dt },
      draft: ref('HandoffDraftResource'),
    },
    additionalProperties: false,
  },
  HandoffDraftPatchRequest: {
    type: 'object',
    required: ['expectedVersion'],
    minProperties: 2,
    properties: {
      expectedVersion: { ...ev },
      fullName: str(120, 2),
      mobile: { ...mainPhone },
      alternateMobile: { ...altPhone },
      email: { type: 'string', format: 'email' },
      businessName: str(150, 2),
      customerTypesRequested: { type: 'array', minItems: 1, uniqueItems: true, items: ref('CustomerType') },
      address: ref('AddressInput'),
      gstin: { type: 'string', pattern: '^[0-9A-Z]{15}$' },
      profileImageAssetId: { type: 'string' },
      additionalInformation: str(1000),
    },
    additionalProperties: false,
  },
  HandoffEmailVerifyRequest: {
    type: 'object',
    required: ['token'],
    properties: { token: { type: 'string', minLength: 20, maxLength: 256, writeOnly: true } },
    additionalProperties: false,
  },
  HandoffSubmitRequest: {
    type: 'object',
    required: ['password', 'consent', 'expectedVersion'],
    properties: {
      password: { type: 'string', minLength: 12, maxLength: 256, writeOnly: true },
      consent: ref('ConsentInput'),
      expectedVersion: { ...ev },
    },
    additionalProperties: false,
  },
  HandoffStateResource: {
    type: 'object',
    required: ['draftId', 'state'],
    properties: {
      draftId: { type: 'string' },
      state: { type: 'string', enum: ['NOT_ISSUED', 'ACTIVE', 'REDEEMED', 'EXPIRED', 'REVOKED', 'SUBMITTED'] },
      issuedAt: { ...dt },
      expiresAt: { ...dt },
      redeemedAt: { ...dt },
      revokedAt: { ...dt },
    },
    additionalProperties: false,
    description: 'State only. The token is never returned after issue.',
  },
  HandoffRevokeRequest: { type: 'object', required: ['reason'], properties: { reason: { ...reasonReq } }, additionalProperties: false },
});
for (const n of ['HandoffDraftResource', 'HandoffSessionResource', 'HandoffStateResource']) envelope(n);
envelope('OnboardingResource');
add({
  method: 'post',
  path: '/handoff/redeem',
  id: 'post_handoff_redeem',
  tag: 'Onboarding',
  summary: 'Redeem single-use hand-off token',
  desc: 'Exchanges a single-use, time-limited staff-created token for a short-lived hand-off session bound to one draft. A second use, an expired or a revoked token returns 410. The token must not appear in logs.',
  sec: 'pub',
  req: 'HandoffRedeemRequest',
  res: 'HandoffSessionResource',
  extraErr: [410],
});
add({
  method: 'get',
  path: '/handoff/draft',
  id: 'get_handoff_draft',
  tag: 'Onboarding',
  summary: 'Read the bound draft',
  desc: 'Returns the minimal draft bound to the hand-off session. No staff-only fields, no password material.',
  sec: 'handoff',
  res: 'HandoffDraftResource',
  extraErr: [410],
});
add({
  method: 'patch',
  path: '/handoff/draft',
  id: 'patch_handoff_draft',
  tag: 'Onboarding',
  summary: 'Customer edits permitted profile fields',
  desc: 'Customer corrects their own details. Changing email resets email verification. Requires expectedVersion.',
  sec: 'handoff',
  req: 'HandoffDraftPatchRequest',
  res: 'HandoffDraftResource',
  ifMatch: true,
  extraErr: [410],
});
add({
  method: 'post',
  path: '/handoff/email/verify',
  id: 'post_handoff_email_verify',
  tag: 'Onboarding',
  summary: 'Consume email verification link for the draft',
  desc: 'Consumes a single-use email verification token for the email on the bound draft.',
  sec: 'handoff',
  req: 'HandoffEmailVerifyRequest',
  res: 'HandoffDraftResource',
  extraErr: [410],
});
add({
  method: 'post',
  path: '/handoff/submit',
  id: 'post_handoff_submit',
  tag: 'Onboarding',
  summary: 'Customer sets password, records consent and submits',
  desc: 'Only the customer can call this. Requires verified email, mandatory fields, versioned consent and Terms acceptance. Moves the record to PENDING_APPROVAL and consumes the hand-off. Requires Idempotency-Key.',
  sec: 'handoff',
  req: 'HandoffSubmitRequest',
  res: 'OnboardingResource',
  ifMatch: true,
  extraErr: [410],
});
add({
  method: 'get',
  path: '/admin/onboarding/drafts/{id}/handoff',
  id: 'get_admin_onboarding_drafts_id_handoff',
  tag: 'Onboarding',
  summary: 'Query hand-off state for a draft',
  desc: 'State of the current hand-off for a draft. Never returns the token.',
  sec: 'admin',
  res: 'HandoffStateResource',
  params: ['id'],
  roles: ['SUPER_ADMIN', 'GENERAL_MANAGER', 'MARKETING'],
  scope: { SUPER_ADMIN: 'global', GENERAL_MANAGER: 'role-policy', MARKETING: 'marketing-owned-and-assigned-pin' },
});
add({
  method: 'post',
  path: '/admin/onboarding/drafts/{id}/handoff/revoke',
  id: 'post_admin_onboarding_drafts_id_handoff_revoke',
  tag: 'Onboarding',
  summary: 'Revoke an active hand-off',
  desc: 'Invalidates the token and any redeemed session for this draft. Reason is audited.',
  sec: 'admin',
  req: 'HandoffRevokeRequest',
  res: 'HandoffStateResource',
  params: ['id'],
  roles: ['SUPER_ADMIN', 'GENERAL_MANAGER', 'MARKETING'],
  scope: { SUPER_ADMIN: 'global', GENERAL_MANAGER: 'role-policy', MARKETING: 'marketing-owned-and-assigned-pin' },
});

// ---------------------------------------------------------------- 2. customer app
defs({
  FavouriteResource: {
    type: 'object',
    required: ['productId', 'addedAt'],
    properties: { productId: { type: 'string' }, addedAt: { ...dt } },
    additionalProperties: false,
  },
  OfferResource: {
    type: 'object',
    required: ['couponId', 'title', 'eligibility'],
    properties: {
      couponId: { type: 'string' },
      title: { type: 'string' },
      description: { type: 'string' },
      discountSummary: { type: 'string' },
      assignedToMe: { type: 'boolean' },
      validFrom: { ...dt },
      validTo: { ...dt },
      eligibility: {
        type: 'object',
        required: ['eligible'],
        properties: { eligible: { type: 'boolean' }, reasons: { type: 'array', items: { type: 'string' } } },
        additionalProperties: false,
      },
    },
    additionalProperties: false,
    description: 'Display only. POST /orders/quote remains the authority for whether a coupon applies.',
  },
  DeviceRegistrationRequest: {
    type: 'object',
    required: ['platform', 'pushToken'],
    properties: {
      platform: { type: 'string', enum: ['ANDROID', 'IOS'] },
      pushToken: { type: 'string', minLength: 10, maxLength: 4096, writeOnly: true },
      appVersion: str(40),
      locale: { type: 'string', enum: ['en', 'hi'] },
    },
    additionalProperties: false,
  },
  DeviceTokenRotateRequest: {
    type: 'object',
    required: ['pushToken'],
    properties: { pushToken: { type: 'string', minLength: 10, maxLength: 4096, writeOnly: true } },
    additionalProperties: false,
  },
  DeviceResource: {
    type: 'object',
    required: ['id', 'platform', 'registeredAt'],
    properties: {
      id: { type: 'string' },
      platform: { type: 'string', enum: ['ANDROID', 'IOS'] },
      appVersion: { type: 'string' },
      registeredAt: { ...dt },
      lastRotatedAt: { ...dt },
    },
    additionalProperties: false,
  },
  TicketThreadResource: {
    type: 'object',
    required: ['ticket', 'messages'],
    properties: {
      ticket: ref('TicketResource'),
      messages: {
        type: 'array',
        items: {
          type: 'object',
          required: ['id', 'authorType', 'body', 'createdAt'],
          properties: {
            id: { type: 'string' },
            authorType: { type: 'string', enum: ['CUSTOMER', 'STAFF'] },
            body: { type: 'string' },
            attachmentAssetIds: { type: 'array', items: { type: 'string' } },
            createdAt: { ...dt },
          },
          additionalProperties: false,
        },
      },
    },
    additionalProperties: false,
  },
  PrivacyRequestCreateRequest: {
    type: 'object',
    required: ['requestType'],
    properties: {
      requestType: { type: 'string', enum: ['ACCESS', 'CORRECTION', 'COMPLETION_UPDATE', 'ERASURE', 'CONSENT_WITHDRAWAL', 'NOMINATION'] },
      details: str(2000),
      consentPurposeCodes: { type: 'array', items: { type: 'string' } },
    },
    additionalProperties: false,
  },
  PrivacyRequestResource: {
    type: 'object',
    required: ['id', 'requestType', 'status', 'receivedAt'],
    properties: {
      id: { type: 'string' },
      requestType: { type: 'string' },
      status: {
        type: 'string',
        enum: ['RECEIVED', 'IDENTITY_VERIFICATION', 'IN_PROGRESS', 'FULFILLED', 'PARTIALLY_FULFILLED', 'REJECTED', 'WITHDRAWN'],
      },
      receivedAt: { ...dt },
      dueAt: { ...dt },
      completedAt: { ...dt },
      outcomeSummary: { type: 'string' },
      legalHoldApplied: { type: 'boolean' },
      customerId: { type: 'string', description: 'Present on admin responses only.' },
      version: { ...ev },
    },
    additionalProperties: false,
  },
  PrivacyRequestProcessRequest: {
    type: 'object',
    required: ['action', 'expectedVersion'],
    properties: {
      action: { type: 'string', enum: ['VERIFY_IDENTITY', 'START', 'FULFIL', 'PARTIALLY_FULFIL', 'REJECT'] },
      reason: { ...reasonReq },
      legalHoldReason: str(500),
      outcomeSummary: str(1000),
      expectedVersion: { ...ev },
    },
    if: { properties: { action: { enum: ['REJECT', 'PARTIALLY_FULFIL'] } }, required: ['action'] },
    then: { required: ['reason'] },
    additionalProperties: false,
  },
});
for (const n of ['FavouriteResource', 'OfferResource', 'DeviceResource', 'TicketThreadResource', 'PrivacyRequestResource']) {
  envelope(n);
  pageEnvelope(n);
}
add({
  method: 'get',
  path: '/customers/me/favourites',
  id: 'get_customers_me_favourites',
  tag: 'Customers',
  summary: 'List my favourite products',
  desc: 'Customer-owned list, newest first.',
  sec: 'cust',
  res: 'FavouriteResource',
  list: true,
  scope: 'customer-owned',
});
add({
  method: 'put',
  path: '/customers/me/favourites/{productId}',
  id: 'put_customers_me_favourites_productId',
  tag: 'Customers',
  summary: 'Add a favourite (idempotent)',
  desc: 'Idempotent by definition: repeating the call leaves one favourite. Product must be visible to the customer.',
  sec: 'cust',
  res: 'FavouriteResource',
  params: ['productId'],
  scope: 'customer-owned',
});
add({
  method: 'delete',
  path: '/customers/me/favourites/{productId}',
  id: 'delete_customers_me_favourites_productId',
  tag: 'Customers',
  summary: 'Remove a favourite (idempotent)',
  desc: 'Removing an absent favourite returns 204.',
  sec: 'cust',
  status: '204',
  params: ['productId'],
  scope: 'customer-owned',
});
add({
  method: 'get',
  path: '/offers',
  id: 'get_offers',
  tag: 'Promotions',
  summary: 'List offers I may be eligible for',
  desc: 'Offers with eligibility reasons for display. The quote is the authority.',
  sec: 'cust',
  res: 'OfferResource',
  list: true,
  scope: 'customer-owned',
});
add({
  method: 'get',
  path: '/customers/me/offers',
  id: 'get_customers_me_offers',
  tag: 'Promotions',
  summary: 'List offers personally assigned to me',
  desc: 'Only coupons assigned to the authenticated customer and not revoked.',
  sec: 'cust',
  res: 'OfferResource',
  list: true,
  scope: 'customer-owned',
});
add({
  method: 'post',
  path: '/customers/me/devices',
  id: 'post_customers_me_devices',
  tag: 'Notifications',
  summary: 'Register a push device',
  desc: 'Multiple devices per customer are allowed. The token is write-only and never returned. Revoked on logout.',
  sec: 'cust',
  req: 'DeviceRegistrationRequest',
  res: 'DeviceResource',
  status: '201',
  scope: 'customer-owned',
});
add({
  method: 'put',
  path: '/customers/me/devices/{deviceId}',
  id: 'put_customers_me_devices_deviceId',
  tag: 'Notifications',
  summary: 'Rotate a device push token',
  desc: 'Replaces the token for an owned device.',
  sec: 'cust',
  req: 'DeviceTokenRotateRequest',
  res: 'DeviceResource',
  params: ['deviceId'],
  scope: 'customer-owned',
});
add({
  method: 'delete',
  path: '/customers/me/devices/{deviceId}',
  id: 'delete_customers_me_devices_deviceId',
  tag: 'Notifications',
  summary: 'Revoke a device',
  desc: 'Stops push to that device. Idempotent.',
  sec: 'cust',
  status: '204',
  params: ['deviceId'],
  scope: 'customer-owned',
});
add({
  method: 'get',
  path: '/tickets/{id}',
  id: 'get_tickets_id',
  tag: 'Support',
  summary: 'Read my ticket and its thread',
  desc: 'Customer-owned ticket with message thread. Internal staff notes are never included.',
  sec: 'cust',
  res: 'TicketThreadResource',
  params: ['id'],
  scope: 'customer-owned',
});
add({
  method: 'post',
  path: '/customers/me/privacy-requests',
  id: 'post_customers_me_privacy_requests',
  tag: 'Customers',
  summary: 'Submit a privacy / data-subject request',
  desc: 'Covers access, correction, completion/update, erasure, consent withdrawal and nomination. Starts the statutory clock; dueAt is set from configuration. Requires Idempotency-Key.',
  sec: 'cust',
  req: 'PrivacyRequestCreateRequest',
  res: 'PrivacyRequestResource',
  status: '201',
  scope: 'customer-owned',
});
add({
  method: 'get',
  path: '/customers/me/privacy-requests',
  id: 'get_customers_me_privacy_requests',
  tag: 'Customers',
  summary: 'List my privacy requests',
  desc: 'Status of requests I submitted.',
  sec: 'cust',
  res: 'PrivacyRequestResource',
  list: true,
  scope: 'customer-owned',
});
add({
  method: 'get',
  path: '/customers/me/privacy-requests/{id}',
  id: 'get_customers_me_privacy_requests_id',
  tag: 'Customers',
  summary: 'Check one privacy request',
  desc: 'Status and outcome of one request.',
  sec: 'cust',
  res: 'PrivacyRequestResource',
  params: ['id'],
  scope: 'customer-owned',
});

// ---------------------------------------------------------------- 3. admin / operations
defs({
  StockExceptionResource: {
    type: 'object',
    required: ['id', 'orderId', 'productId', 'requiredQuantity', 'availableQuantity', 'unitCode', 'status', 'createdAt'],
    properties: {
      id: { type: 'string' },
      orderId: { type: 'string' },
      orderLineId: { type: 'string' },
      productId: { type: 'string' },
      variantId: { type: 'string' },
      requiredQuantity: { type: 'string', pattern: '^\\d+(\\.\\d+)?$' },
      availableQuantity: { type: 'string', pattern: '^\\d+(\\.\\d+)?$' },
      unitCode: { type: 'string' },
      status: { type: 'string', enum: ['OPEN', 'RESOLVED'] },
      resolution: { type: 'string', enum: ['FULFIL_PARTIAL', 'BACKORDER', 'CANCEL_LINE', 'ADJUST_AND_FULFIL'] },
      createdAt: { ...dt },
      resolvedAt: { ...dt },
      version: { ...ev },
    },
    additionalProperties: false,
  },
  StockExceptionResolveRequest: {
    type: 'object',
    required: ['resolution', 'expectedVersion'],
    properties: {
      resolution: { type: 'string', enum: ['FULFIL_PARTIAL', 'BACKORDER', 'CANCEL_LINE', 'ADJUST_AND_FULFIL'] },
      fulfilQuantity: { type: 'string', pattern: '^\\d+(\\.\\d+)?$' },
      note: str(500),
      expectedVersion: { ...ev },
    },
    if: { properties: { resolution: { const: 'FULFIL_PARTIAL' } }, required: ['resolution'] },
    then: { required: ['fulfilQuantity'] },
    additionalProperties: false,
  },
  AdminOrderEditRequest: {
    type: 'object',
    required: ['reason', 'expectedVersion'],
    minProperties: 3,
    properties: {
      reason: { ...reasonReq },
      expectedVersion: { ...ev },
      lines: {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          required: ['orderLineId', 'quantity'],
          properties: { orderLineId: { type: 'string' }, quantity: { type: 'string', pattern: '^\\d+(\\.\\d+)?$' } },
          additionalProperties: false,
        },
      },
      customerConsentConfirmed: { type: 'boolean', description: 'Must be true once the order is paid (PRD 11).' },
    },
    additionalProperties: false,
  },
  AdminOrderCancelRequest: {
    type: 'object',
    required: ['reason', 'expectedVersion'],
    properties: { reason: { ...reasonReq }, expectedVersion: { ...ev }, customerConsentConfirmed: { type: 'boolean' } },
    additionalProperties: false,
  },
  CashDisputeRequest: {
    type: 'object',
    required: ['reason', 'expectedVersion'],
    properties: { reason: { ...reasonReq }, expectedVersion: { ...ev } },
    additionalProperties: false,
  },
  CashReversalRequest: {
    type: 'object',
    required: ['reason', 'expectedVersion'],
    properties: { reason: { ...reasonReq }, expectedVersion: { ...ev } },
    additionalProperties: false,
  },
  CashCorrectionRequest: {
    type: 'object',
    required: ['reason', 'expectedVersion'],
    minProperties: 3,
    properties: {
      reason: { ...reasonReq },
      expectedVersion: { ...ev },
      amountPaise: { type: 'integer', minimum: 1 },
      receiptReference: str(100),
      note: str(500),
      evidenceAssetIds: { type: 'array', items: { type: 'string' } },
    },
    additionalProperties: false,
    description: 'Super Admin correction of a disputed or reversed collection. Posts a new ledger entry; never edits the original.',
  },
  CouponAssignmentResource: {
    type: 'object',
    required: ['id', 'couponId', 'customerId', 'status', 'assignedAt'],
    properties: {
      id: { type: 'string' },
      couponId: { type: 'string' },
      customerId: { type: 'string' },
      assignedBy: ref('ActorResource'),
      assignedAt: { ...dt },
      status: { type: 'string', enum: ['ACTIVE', 'REVOKED', 'REDEEMED', 'EXPIRED'] },
      revokedAt: { ...dt },
      revokedBy: ref('ActorResource'),
      revokeReason: { type: 'string' },
    },
    additionalProperties: false,
  },
  CouponAssignmentRevokeRequest: {
    type: 'object',
    required: ['reason'],
    properties: { reason: { ...reasonReq } },
    additionalProperties: false,
  },
  TicketEscalateRequest: {
    type: 'object',
    required: ['toLevel', 'reason'],
    properties: { toLevel: { type: 'integer', minimum: 2, maximum: 3 }, reason: { ...reasonReq } },
    additionalProperties: false,
  },
});
for (const n of ['StockExceptionResource', 'CouponAssignmentResource']) {
  envelope(n);
  pageEnvelope(n);
}
const orderRes = S.OrderResourceEnvelope
  ? 'OrderResource'
  : (Object.keys(S).find((k) => /^Order\w*ResourceEnvelope$/.test(k)) || '').replace('Envelope', '');
must(orderRes, 'no order resource envelope found');
add({
  method: 'get',
  path: '/admin/inventory/exceptions',
  id: 'get_admin_inventory_exceptions',
  tag: 'Inventory',
  summary: 'List stock exceptions',
  desc: 'Open and resolved stock exceptions raised when approved-and-paid orders cannot be fully served. Stable order: createdAt desc, id desc.',
  sec: 'admin',
  res: 'StockExceptionResource',
  list: true,
  roles: SAGMAM,
  q: [{ name: 'status', in: 'query', required: false, schema: { type: 'string', enum: ['OPEN', 'RESOLVED'] } }],
});
add({
  method: 'get',
  path: '/admin/inventory/exceptions/{id}',
  id: 'get_admin_inventory_exceptions_id',
  tag: 'Inventory',
  summary: 'Read one stock exception',
  desc: 'Detail with order and line context.',
  sec: 'admin',
  res: 'StockExceptionResource',
  params: ['id'],
  roles: SAGMAM,
});
add({
  method: 'post',
  path: '/admin/inventory/exceptions/{id}/resolve',
  id: 'post_admin_inventory_exceptions_id_resolve',
  tag: 'Inventory',
  summary: 'Resolve a stock exception',
  desc: 'Partial fulfilment, backorder, line cancellation or adjust-and-fulfil. Atomic stock effect; audited. Requires Idempotency-Key.',
  sec: 'admin',
  req: 'StockExceptionResolveRequest',
  res: 'StockExceptionResource',
  params: ['id'],
  ifMatch: true,
  roles: SAGM,
});
add({
  method: 'patch',
  path: '/admin/orders/{id}',
  id: 'patch_admin_orders_id',
  tag: 'Order administration',
  summary: 'Management edit of an order',
  desc: 'Reasoned edit with version check. After payment, customer consent must be recorded. Illegal in terminal states.',
  sec: 'admin',
  req: 'AdminOrderEditRequest',
  res: orderRes,
  params: ['id'],
  ifMatch: true,
  roles: SAGM,
});
add({
  method: 'post',
  path: '/admin/orders/{id}/cancel',
  id: 'post_admin_orders_id_cancel',
  tag: 'Order administration',
  summary: 'Management cancel of an order',
  desc: 'Reasoned cancel with version check. Paid orders additionally require the refund path, which stays Super Admin only.',
  sec: 'admin',
  req: 'AdminOrderCancelRequest',
  res: orderRes,
  params: ['id'],
  ifMatch: true,
  roles: SAGM,
});
add({
  method: 'post',
  path: '/admin/cash-collections/{id}/dispute',
  id: 'post_admin_cash_collections_id_dispute',
  tag: 'Cash collection administration',
  summary: 'Mark a cash collection disputed',
  desc: 'Explicit transition to DISPUTED. Ledger effect is deferred until resolution.',
  sec: 'admin',
  req: 'CashDisputeRequest',
  res: 'CashCollectionResource',
  params: ['id'],
  ifMatch: true,
  roles: SAGM,
});
add({
  method: 'post',
  path: '/admin/cash-collections/{id}/reverse',
  id: 'post_admin_cash_collections_id_reverse',
  tag: 'Cash collection administration',
  summary: 'Reverse an approved cash collection',
  desc: 'Posts an immutable reversing ledger entry; never deletes the original.',
  sec: 'admin',
  req: 'CashReversalRequest',
  res: 'CashCollectionResource',
  params: ['id'],
  ifMatch: true,
  roles: SAGM,
});
add({
  method: 'post',
  path: '/admin/cash-collections/{id}/correct',
  id: 'post_admin_cash_collections_id_correct',
  tag: 'Cash collection administration',
  summary: 'Super Admin correction and resubmission',
  desc: 'Corrects a disputed or reversed collection and resubmits it for approval. The approver cannot be the corrector.',
  sec: 'admin',
  req: 'CashCorrectionRequest',
  res: 'CashCollectionResource',
  params: ['id'],
  ifMatch: true,
  roles: SA,
});
defs({
  CashBankNumberRequest: {
    type: 'object',
    required: ['bankTransactionNumber', 'expectedVersion'],
    properties: {
      bankTransactionNumber: {
        type: 'string',
        minLength: 4,
        maxLength: 64,
        pattern: '^[A-Za-z0-9][A-Za-z0-9 ./_-]*$',
        description:
          'Typed by hand from the bank record: 4 to 64 characters from letters, digits, space, dot, slash, underscore and hyphen, with at least 4 letters or digits (my proposal, accepted by the owner 2026-12-08, D-0082). Two numbers that differ only in case, spaces or separators are the same number.',
      },
      expectedVersion: { ...ev },
      reason: {
        ...reasonReq,
        description: 'Required by the server when an existing number is being replaced; the old and new number are both audited.',
      },
    },
    additionalProperties: false,
  },
});
add({
  method: 'post',
  path: '/admin/cash-collections/{id}/bank-transaction-number',
  id: 'post_admin_cash_collections_id_bank_transaction_number',
  tag: 'Cash collection administration',
  summary: 'Record the bank transaction number for counter cash',
  desc: 'Super Admin types the bank transaction number against counter cash that Super Admin entered (owner 2026-12-08, OPEN-13). Allowed only when the collection is APPROVED with approvalMode WAIVED_SUPER_ADMIN_COUNTER (409 otherwise). Sets the number, or replaces it when a reason is given; the audit event keeps the old and the new value. The system does not check the number against the bank. A bank transaction number can be used once (owner 2026-12-08 17:46 IST, D-0083): a number already recorded on any entry, including an entry where it was recorded and later replaced, is refused with 409; two numbers that differ only in case, spaces or separators are the same number; fewer than 4 letters or digits gives 422. Requires Idempotency-Key.',
  sec: 'admin',
  req: 'CashBankNumberRequest',
  res: 'CashCollectionResource',
  params: ['id'],
  ifMatch: true,
  roles: SA,
});
defs({
  MfaResetRequest: {
    type: 'object',
    required: ['reason'],
    properties: {
      reason: {
        ...reasonReq,
        description: 'Why the authenticator is being reset (for example: phone lost). Kept in the audit event; not sent to the person.',
      },
    },
    additionalProperties: false,
  },
});
add({
  method: 'post',
  path: '/admin/users/{id}/mfa/reset',
  id: 'post_admin_users_id_mfa_reset',
  tag: 'User administration',
  summary: "Reset a management user's two-step verification",
  desc: "Super Admin resets another management user's two-step verification when that person lost their authenticator (owner 2026-12-08 19:08 IST, OPEN-18). Removes the authenticator and the recovery codes, ends every session of that user and writes an audit event with the reason. The password is not changed or bypassed: at the next sign-in the person proves the password and must set up a new authenticator before doing anything else; a short notice email is queued to them. 404 when the id is not a management user. 403 SELF_MFA_RESET_REFUSED when the target is the caller: the Super Admin's own reset is an operator action that needs database access (apps/api/scripts/reset-management-mfa.js), so a stolen Super Admin session cannot remove its own second factor. 409 MFA_NOT_ENROLLED when there is nothing to reset. Requires Idempotency-Key and a recent critical re-authentication.",
  sec: 'admin',
  req: 'MfaResetRequest',
  res: 'UserResource',
  params: ['id'],
  roles: SA,
});
// draft.13 (D-0102): the contract had an upload intent and a "complete" step but no operation that receives the bytes.
// The bytes go to the API (not straight to object storage) because the storage host is not chosen (OPEN-19).
add({
  method: 'put',
  path: '/assets/{id}/content',
  id: 'put_assets_id_content',
  tag: 'Platform',
  summary: 'Send the bytes of an upload',
  desc: "Sends the file for an upload intent created by POST /assets/upload-intents or POST /admin/assets/upload-intents. The body is the raw file (not JSON). Send exactly the headers listed in the intent's requiredHeaders: Content-Type must be the contentType declared in the intent and X-Upload-Token the one-time token returned there. Only the person who created the intent may send the bytes, and only once, before expiresAt. The server counts bytes while it receives them: more than maxBytes answers 413 and a count that differs from the declared sizeBytes answers 422 UPLOAD_REJECTED; both end the upload (ask for a new intent). Nothing is published here: the file is held in private quarantine as UPLOADED until POST /assets/{id}/complete checks it. 403 UPLOAD_TOKEN_INVALID for a missing or wrong token, 409 when the bytes were already received, 410 when the intent expired.",
  sec: 'cust',
  res: 'AssetUploadResource',
  params: ['id'],
  extraErr: [410, 423],
});
{
  const put = d.paths['/assets/{id}/content'].put;
  put.security = [{ bearerAuth: [] }, { adminSession: [] }];
  put.parameters.push({ $ref: '#/components/parameters/UploadToken' }, { $ref: '#/components/parameters/CsrfToken' });
  const file = { schema: { type: 'string', format: 'binary' } };
  put.requestBody = {
    required: true,
    description: 'The raw file. Only the media types the intent declared are accepted; JSON is not.',
    content: { 'image/jpeg': file, 'image/png': file, 'image/webp': file, 'application/pdf': file, 'text/csv': file },
  };
  put.responses['413'] = { $ref: '#/components/responses/PayloadTooLarge' };
  put.responses['415'] = { $ref: '#/components/responses/UnsupportedMediaType' };
  put.responses['503'] = { $ref: '#/components/responses/ServiceUnavailable' };
  put.responses = Object.fromEntries(Object.entries(put.responses).sort((a, b) => a[0] - b[0]));
}
add({
  method: 'get',
  path: '/admin/coupons/{id}/assignments',
  id: 'get_admin_coupons_id_assignments',
  tag: 'Promotions',
  summary: 'List assignments of a coupon',
  desc: 'Assignment history including revoked entries.',
  sec: 'admin',
  res: 'CouponAssignmentResource',
  list: true,
  params: ['id'],
  roles: ALL4,
  scope: { SUPER_ADMIN: 'global', GENERAL_MANAGER: 'global', ASSISTANT_MANAGER: 'global', MARKETING: 'marketing-owned-and-assigned-pin' },
});
add({
  method: 'post',
  path: '/admin/coupons/{id}/assignments/{assignmentId}/revoke',
  id: 'post_admin_coupons_id_assignments_assignmentId_revoke',
  tag: 'Promotions',
  summary: 'Revoke a coupon assignment',
  desc: 'Idempotent: revoking an already revoked assignment returns the stored result. Redeemed assignments cannot be revoked (409).',
  sec: 'admin',
  req: 'CouponAssignmentRevokeRequest',
  res: 'CouponAssignmentResource',
  params: ['id', 'assignmentId'],
  roles: SAGM,
});
add({
  method: 'post',
  path: '/admin/tickets/{id}/escalate',
  id: 'post_admin_tickets_id_escalate',
  tag: 'Support administration',
  summary: 'Escalate a ticket to L2 or L3',
  desc: 'L1 Assistant Manager to L2 General Manager to L3 Super Admin (PRD 6.6). Reason audited.',
  sec: 'admin',
  req: 'TicketEscalateRequest',
  res: 'TicketResource',
  params: ['id'],
  roles: SAGMAM,
});

// privacy admin
add({
  method: 'get',
  path: '/admin/privacy-requests',
  id: 'get_admin_privacy_requests',
  tag: 'Administration',
  summary: 'List privacy requests',
  desc: 'Queue sorted by dueAt asc.',
  sec: 'admin',
  res: 'PrivacyRequestResource',
  list: true,
  roles: SAGMAM,
  q: [{ name: 'status', in: 'query', required: false, schema: { type: 'string' } }],
});
add({
  method: 'get',
  path: '/admin/privacy-requests/{id}',
  id: 'get_admin_privacy_requests_id',
  tag: 'Administration',
  summary: 'Read a privacy request',
  desc: 'Detail including legal-hold flag.',
  sec: 'admin',
  res: 'PrivacyRequestResource',
  params: ['id'],
  roles: SAGMAM,
});
add({
  method: 'post',
  path: '/admin/privacy-requests/{id}/process',
  id: 'post_admin_privacy_requests_id_process',
  tag: 'Administration',
  summary: 'Advance a privacy request',
  desc: 'Identity verification, start, fulfil, partial fulfil or reject. Legal retention is applied before erasure. Audited. Requires Idempotency-Key.',
  sec: 'admin',
  req: 'PrivacyRequestProcessRequest',
  res: 'PrivacyRequestResource',
  params: ['id'],
  ifMatch: true,
  roles: SAGM,
});

// grievance admin (statutory)
Object.assign(S.GrievanceResource.properties, {
  complaintCopyIssuedAt: { ...dt },
  escalationLevel: { type: 'integer', minimum: 1, maximum: 3 },
  version: { ...ev },
});
defs({
  GrievanceAcknowledgeRequest: {
    type: 'object',
    required: ['expectedVersion'],
    properties: { expectedVersion: { ...ev }, note: str(500) },
    additionalProperties: false,
  },
  GrievanceResolveRequest: {
    type: 'object',
    required: ['resolution', 'expectedVersion'],
    properties: { resolution: str(2000, 3), expectedVersion: { ...ev } },
    additionalProperties: false,
  },
  GrievanceEscalateRequest: {
    type: 'object',
    required: ['reason', 'expectedVersion'],
    properties: { reason: { ...reasonReq }, expectedVersion: { ...ev } },
    additionalProperties: false,
  },
});
pageEnvelope('GrievanceResource');
envelope('GrievanceResource');
add({
  method: 'get',
  path: '/admin/grievances',
  id: 'get_admin_grievances',
  tag: 'Support administration',
  summary: 'List statutory grievances',
  desc: 'Separate from tickets. Sorted by dueAt asc. Deadlines come from configuration; counsel confirms values.',
  sec: 'admin',
  res: 'GrievanceResource',
  list: true,
  roles: SAGMAM,
});
add({
  method: 'get',
  path: '/admin/grievances/{id}',
  id: 'get_admin_grievances_id',
  tag: 'Support administration',
  summary: 'Read a grievance',
  desc: 'Detail with acknowledgement and complaint-copy timestamps.',
  sec: 'admin',
  res: 'GrievanceResource',
  params: ['id'],
  roles: SAGMAM,
});
add({
  method: 'post',
  path: '/admin/grievances/{id}/acknowledge',
  id: 'post_admin_grievances_id_acknowledge',
  tag: 'Support administration',
  summary: 'Acknowledge and issue complaint copy',
  desc: 'Records acknowledgement time and issues the complaint copy to the complainant.',
  sec: 'admin',
  req: 'GrievanceAcknowledgeRequest',
  res: 'GrievanceResource',
  params: ['id'],
  ifMatch: true,
  roles: SAGM,
});
add({
  method: 'post',
  path: '/admin/grievances/{id}/resolve',
  id: 'post_admin_grievances_id_resolve',
  tag: 'Support administration',
  summary: 'Resolve a grievance',
  desc: 'Records the resolution text and time. Requires Idempotency-Key.',
  sec: 'admin',
  req: 'GrievanceResolveRequest',
  res: 'GrievanceResource',
  params: ['id'],
  ifMatch: true,
  roles: SAGM,
});
add({
  method: 'post',
  path: '/admin/grievances/{id}/escalate',
  id: 'post_admin_grievances_id_escalate',
  tag: 'Support administration',
  summary: 'Escalate a grievance',
  desc: 'Raises the escalation level with reason.',
  sec: 'admin',
  req: 'GrievanceEscalateRequest',
  res: 'GrievanceResource',
  params: ['id'],
  ifMatch: true,
  roles: SAGM,
});

// notification configuration (typed; no secrets in the API)
defs({
  NotificationTemplateResource: {
    type: 'object',
    required: ['key', 'channel', 'language', 'body', 'status', 'version'],
    properties: {
      key: { type: 'string' },
      channel: { type: 'string', enum: ['IN_APP', 'PUSH', 'SMS', 'EMAIL'] },
      language: { type: 'string', enum: ['en', 'hi'] },
      subject: { type: 'string' },
      body: { type: 'string' },
      placeholders: { type: 'array', items: { type: 'string' } },
      status: { type: 'string', enum: ['DRAFT', 'PUBLISHED'] },
      version: { ...ev },
      updatedAt: { ...dt },
    },
    additionalProperties: false,
  },
  NotificationTemplateUpsertRequest: {
    type: 'object',
    required: ['body', 'expectedVersion'],
    properties: { subject: str(200), body: str(4000, 1), expectedVersion: { type: 'integer', minimum: 0 } },
    additionalProperties: false,
  },
  NotificationTemplatePublishRequest: {
    type: 'object',
    required: ['expectedVersion'],
    properties: { expectedVersion: { ...ev } },
    additionalProperties: false,
  },
  NotificationRoutingResource: {
    type: 'object',
    required: ['routes', 'version'],
    properties: {
      routes: {
        type: 'array',
        items: {
          type: 'object',
          required: ['event', 'channels', 'enabled'],
          properties: {
            event: { type: 'string' },
            channels: { type: 'array', uniqueItems: true, items: { type: 'string', enum: ['IN_APP', 'PUSH', 'SMS', 'EMAIL'] } },
            enabled: { type: 'boolean' },
          },
          additionalProperties: false,
        },
      },
      version: { ...ev },
    },
    additionalProperties: false,
    description: 'In-app is the source of history; other channels are delivery channels.',
  },
  NotificationRoutingPutRequest: {
    type: 'object',
    required: ['routes', 'expectedVersion'],
    properties: { routes: { type: 'array' }, expectedVersion: { type: 'integer', minimum: 0 } },
    additionalProperties: false,
  },
  NotificationProviderResource: {
    type: 'object',
    required: ['channel', 'enabled'],
    properties: {
      channel: { type: 'string', enum: ['PUSH', 'SMS', 'EMAIL'] },
      providerCode: { type: 'string' },
      enabled: { type: 'boolean' },
      senderIdRef: { type: 'string' },
      healthy: { type: 'boolean' },
      version: { ...ev },
    },
    additionalProperties: false,
    description: 'Non-secret settings only. Provider credentials live in the secret manager, never in this API.',
  },
  NotificationProviderPutRequest: {
    type: 'object',
    required: ['enabled', 'expectedVersion'],
    properties: { enabled: { type: 'boolean' }, senderIdRef: str(100), expectedVersion: { type: 'integer', minimum: 0 } },
    additionalProperties: false,
  },
});
S.NotificationRoutingPutRequest.properties.routes = S.NotificationRoutingResource.properties.routes;
for (const n of ['NotificationTemplateResource', 'NotificationRoutingResource', 'NotificationProviderResource']) {
  envelope(n);
  pageEnvelope(n);
}
add({
  method: 'get',
  path: '/admin/notification-templates',
  id: 'get_admin_notification_templates',
  tag: 'Settings',
  summary: 'List notification templates',
  desc: 'Draft and published templates per key, channel and language.',
  sec: 'admin',
  res: 'NotificationTemplateResource',
  list: true,
  roles: SAGMAM,
});
add({
  method: 'put',
  path: '/admin/notification-templates/{key}/{channel}/{language}',
  id: 'put_admin_notification_templates_key_channel_language',
  tag: 'Settings',
  summary: 'Save a template draft',
  desc: 'Restricted placeholders only; unknown placeholders are rejected. expectedVersion 0 creates.',
  sec: 'admin',
  req: 'NotificationTemplateUpsertRequest',
  res: 'NotificationTemplateResource',
  params: ['key', 'channel', 'language'],
  ifMatch: true,
  roles: SAGM,
});
add({
  method: 'post',
  path: '/admin/notification-templates/{key}/{channel}/{language}/publish',
  id: 'post_admin_notification_templates_key_channel_language_publish',
  tag: 'Settings',
  summary: 'Publish a template draft',
  desc: 'Publishes the current draft. Audited.',
  sec: 'admin',
  req: 'NotificationTemplatePublishRequest',
  res: 'NotificationTemplateResource',
  params: ['key', 'channel', 'language'],
  ifMatch: true,
  roles: SAGM,
});
add({
  method: 'get',
  path: '/admin/notification-routing',
  id: 'get_admin_notification_routing',
  tag: 'Settings',
  summary: 'Read event routing',
  desc: 'Which events go to which channels.',
  sec: 'admin',
  res: 'NotificationRoutingResource',
  roles: SAGMAM,
});
add({
  method: 'put',
  path: '/admin/notification-routing',
  id: 'put_admin_notification_routing',
  tag: 'Settings',
  summary: 'Replace event routing',
  desc: 'Replaces the routing table with version check.',
  sec: 'admin',
  req: 'NotificationRoutingPutRequest',
  res: 'NotificationRoutingResource',
  ifMatch: true,
  roles: SAGM,
});
add({
  method: 'get',
  path: '/admin/notification-providers',
  id: 'get_admin_notification_providers',
  tag: 'Settings',
  summary: 'List provider settings',
  desc: 'Non-secret provider state per channel.',
  sec: 'admin',
  res: 'NotificationProviderResource',
  list: true,
  roles: SAGMAM,
});
add({
  method: 'put',
  path: '/admin/notification-providers/{channel}',
  id: 'put_admin_notification_providers_channel',
  tag: 'Settings',
  summary: 'Update provider settings',
  desc: 'Enable or disable a channel and set the sender reference. No credentials.',
  sec: 'admin',
  req: 'NotificationProviderPutRequest',
  res: 'NotificationProviderResource',
  params: ['channel'],
  ifMatch: true,
  roles: SA,
});

// owner decision 2026-12-07 (D-0041): customer may mark their own order Collected
defs({
  CustomerOrderCollectedRequest: {
    type: 'object',
    required: ['expectedVersion'],
    properties: { expectedVersion: { ...ev } },
    additionalProperties: false,
    description: 'Allowed only while the order is READY_FOR_PICKUP and owned by the caller. No proof of pickup is required (PRD 10).',
  },
});
add({
  method: 'post',
  path: '/orders/{id}/collected',
  id: 'post_orders_id_collected',
  tag: 'Orders',
  summary: 'Customer confirms collection of own order',
  desc: "Moves the caller's own order from READY_FOR_PICKUP to COLLECTED. Any other state returns 409. Staff can still record collection through the admin operation. Requires Idempotency-Key.",
  sec: 'cust',
  req: 'CustomerOrderCollectedRequest',
  res: orderRes,
  params: ['id'],
  ifMatch: true,
  scope: 'customer-owned',
});
// owner decisions on the audit log: 2026-12-07 (D-0042) restricted it to PRD 6.6; 2026-12-08 (Q-17, D-0060) changed the 6.6 cell
// for Assistant Manager to "Yes" (read only). Export stays Super Admin only (PRD 14). x-required-roles is derived from the policy
// table by annotateAuthz; the text here must agree with it (a test checks the roles).
for (const id of ['get_admin_audit_events', 'get_admin_audit_events_id', 'post_admin_audit_events_export']) {
  const o = Object.values(d.paths)
    .flatMap((i) => Object.values(i))
    .find((x) => x.operationId === id);
  must(o, id);
  o.description +=
    id === 'post_admin_audit_events_export'
      ? ' Super Admin only.'
      : ' Super Admin and Assistant Manager (read only; owner decision Q-17, 2026-12-08).';
  o.description +=
    ' Another role may be granted access only by an explicit, audited Super Admin policy exception in rolePermissionPolicies.';
}
// platform health (needed for load balancer checks; contract-first)
defs({
  HealthResource: {
    type: 'object',
    required: ['status', 'time'],
    properties: { status: { type: 'string', enum: ['ok'] }, version: { type: 'string' }, time: { ...dt } },
    additionalProperties: false,
  },
});
envelope('HealthResource');
add({
  method: 'get',
  path: '/health',
  id: 'get_health',
  tag: 'Platform',
  summary: 'Liveness check',
  desc: 'Process liveness only. Reveals no configuration, dependency state or secrets.',
  sec: 'pub',
  res: 'HealthResource',
});
// ---------------------------------------------------------------- draft.19: pricing class sources, catalogue list shape and selection (D-0114)
// 1. The two catalogue list operations answered a single-item envelope; they answer a page.
{
  const sel = [
    {
      name: 'customerType',
      in: 'query',
      required: false,
      description:
        'The customer type the customer is shopping as. Must be one of the types the account is approved for. When left out: the one approved type, or 422 CUSTOMER_TYPE_REQUIRED when there are several. A management session must not send it (use previewCustomerType).',
      schema: ref('CustomerType'),
    },
    {
      name: 'addressId',
      in: 'query',
      required: false,
      description:
        'One of the customer’s own active addresses. When left out: the default address. A management session must not send it (use previewPin).',
      schema: { type: 'string', minLength: 1 },
    },
  ];
  const cats = d.paths['/catalogue/categories'].get;
  cats.responses['200'].content['application/json'].schema = ref('CategoryResourcePageEnvelope');
  cats.parameters = [...(cats.parameters ?? []), ...page];
  const prods = d.paths['/catalogue/products'].get;
  prods.responses['200'].content['application/json'].schema = ref('ProductResourcePageEnvelope');
  prods.parameters = [
    ...(prods.parameters ?? []),
    ...sel,
    { name: 'categoryId', in: 'query', required: false, schema: { type: 'string', minLength: 1 } },
    ...page,
  ];
  const one = d.paths['/catalogue/products/{id}'].get;
  one.parameters = [...(one.parameters ?? []), ...sel];
  prods.description +=
    ' Lists only products that are PUBLISHED and VISIBLE, serve the selected address’s PIN code for the selected customer type. A product that does not fit is not listed, and its detail is 404.';
}
// 2. The pricing class of a customer comes from two places (owner 2026-12-09): the customer account, set when Super Admin or General Manager approves it, and a default for a customer type in a PIN code.
S.ApprovalRequest.properties.pricingClassId = {
  type: 'string',
  description:
    'Optional. The pricing class of this customer account (an ACTIVE class). Only a Super Admin or General Manager may set it; 422 PRICING_CLASS_NOT_FOUND_OR_INACTIVE otherwise. It overrides the default for the customer type and PIN code (D-0114).',
};
S.CustomerResource.properties.pricingClassId = {
  type: 'string',
  description: 'The pricing class set on the account when it was approved. Shown only to roles that may read base prices.',
};
defs({
  PriceClassDefaultRequest: {
    type: 'object',
    required: ['pinCodeId', 'customerType'],
    properties: {
      pinCodeId: str(64, 1),
      customerType: ref('CustomerType'),
      pricingClassId: {
        type: 'string',
        description: 'An ACTIVE pricing class. Leave it out to remove the default for this type and PIN code.',
      },
    },
    additionalProperties: false,
  },
  PriceClassDefaultResource: {
    type: 'object',
    required: ['pinCodeId', 'customerType'],
    properties: {
      pinCodeId: { type: 'string' },
      customerType: ref('CustomerType'),
      pricingClassId: { type: 'string' },
      updatedAt: { type: 'string', format: 'date-time' },
    },
    additionalProperties: false,
  },
});
S.PriceClassDefaultResourceEnvelope = {
  type: 'object',
  required: ['data', 'requestId'],
  properties: { data: ref('PriceClassDefaultResource'), requestId: { type: 'string' } },
  additionalProperties: false,
};
S.PriceClassDefaultResourcePageEnvelope = {
  type: 'object',
  required: ['items', 'requestId'],
  properties: {
    items: { type: 'array', items: ref('PriceClassDefaultResource') },
    nextCursor: { type: ['string', 'null'] },
    requestId: { type: 'string' },
  },
  additionalProperties: false,
};
add({
  method: 'get',
  path: '/admin/pricing/class-defaults',
  id: 'get_admin_pricing_class_defaults',
  tag: 'Pricing',
  summary: 'Default pricing class for a customer type in a PIN code',
  desc: 'Lists the defaults. A customer account’s own class (set at approval) wins over this default; with neither, only a rule with no class applies (D-0114). Readable by Super Admin, General Manager and Assistant Manager.',
  sec: 'admin',
  res: 'PriceClassDefaultResource',
  list: true,
  roles: ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER'],
  q: [
    { name: 'pinCodeId', in: 'query', required: false, schema: { type: 'string', minLength: 1 } },
    { name: 'customerType', in: 'query', required: false, schema: ref('CustomerType') },
  ],
});
add({
  method: 'put',
  path: '/admin/pricing/class-defaults',
  id: 'put_admin_pricing_class_defaults',
  tag: 'Pricing',
  summary: 'Set or remove the default pricing class for a customer type in a PIN code',
  desc: 'Sets the default for the pair, replacing an earlier one; leaving pricingClassId out removes it. The PIN code must be an active PIN_CODE place and the class ACTIVE. Super Admin and General Manager (base-price permission, no second person). Repeating the same request changes nothing. Audited.',
  sec: 'admin',
  req: 'PriceClassDefaultRequest',
  res: 'PriceClassDefaultResource',
  roles: ['SUPER_ADMIN', 'GENERAL_MANAGER'],
});
note(
  'N12 draft.19: the catalogue list operations answer a page and take customerType, addressId and categoryId; ApprovalRequest and CustomerResource carry the account pricing class; two operations keep the default class for a customer type in a PIN code (D-0114)',
);
// ---------------------------------------------------------------- draft.20: the central stock location master (D-0115)
// The owner's rule: Super Admin validates the physical farm/location master before any opening stock is posted. The v1.1 contract had no
// way to do that, so two operations are added.
defs({
  InventoryLocationRequest: {
    type: 'object',
    required: ['name', 'address', 'validated'],
    properties: {
      name: str(150, 1),
      address: str(500, 5),
      validated: {
        type: 'boolean',
        description:
          'true: the Super Admin confirms the name and address are the real farm / pickup location. Opening stock cannot be posted until this is true.',
      },
      expectedVersion: { type: 'integer', minimum: 1 },
    },
    additionalProperties: false,
  },
  InventoryLocationResource: {
    type: 'object',
    required: ['locationCode', 'validated', 'version'],
    properties: {
      locationCode: { type: 'string', const: 'CENTRAL' },
      name: { type: 'string' },
      address: { type: 'string' },
      validated: { type: 'boolean' },
      validatedAt: { type: 'string', format: 'date-time' },
      validatedBy: ref('ActorResource'),
      version: { type: 'integer' },
    },
    additionalProperties: false,
  },
});
S.InventoryLocationResourceEnvelope = {
  type: 'object',
  required: ['data', 'requestId'],
  properties: { data: ref('InventoryLocationResource'), requestId: { type: 'string' } },
  additionalProperties: false,
};
add({
  method: 'get',
  path: '/admin/inventory/location',
  id: 'get_admin_inventory_location',
  tag: 'Inventory',
  summary: 'The central stock location',
  desc: 'The one stock and pickup location of Release 1 (code CENTRAL). Until the Super Admin has validated it the record exists with no name or address and validated:false. Super Admin, General Manager and Assistant Manager read.',
  sec: 'admin',
  res: 'InventoryLocationResource',
  roles: ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER'],
});
add({
  method: 'put',
  path: '/admin/inventory/location',
  id: 'put_admin_inventory_location',
  tag: 'Inventory',
  summary: 'Enter and validate the central stock location',
  desc: 'Super Admin only, recent critical re-authentication. Saves the name and address; validated:true records who confirmed them and when. validated:false clears the validation; a name or address saved with validated:true is the Super Admin confirming the new values. 412 VERSION_MISMATCH when expectedVersion is given and out of date. Audited. POST /admin/inventory/opening-balance is refused with 409 LOCATION_NOT_VALIDATED until validated is true.',
  sec: 'admin',
  req: 'InventoryLocationRequest',
  res: 'InventoryLocationResource',
  roles: ['SUPER_ADMIN'],
});
d.paths['/admin/inventory/opening-balance'].post.description +=
  ' Refused with 409 LOCATION_NOT_VALIDATED until the Super Admin has validated the central location (PUT /admin/inventory/location), and with 409 OPENING_BALANCE_ALREADY_POSTED for a product or variant that already has opening stock. Stock is tracked per variant when the product has variants (variantId then required), otherwise variantId must be left out.';
d.paths['/admin/inventory/adjustments'].post.description +=
  ' Creates the adjustment waiting for approval (PENDING_APPROVAL). The contract has no submit or reject operation, so DRAFT and REJECTED are not reachable (D-0115); the status parameter, if sent, must be PENDING_APPROVAL. The approver can never be the creator.';
note('N13 draft.20: GET and PUT /admin/inventory/location keep and validate the central stock location before opening stock (D-0115)');

// ---------------------------------------------------------------- draft.21: cart, quote, place order, approve, reject, cancel (D-0116)
// OrderResource had no place to show the amount a customer must accept after management re-prices an order (PRD 10.5, 12.2) and no reason
// for a rejection or cancellation, so two optional properties are added.
S.OrderResource.properties.statusReason = {
  type: 'string',
  description: 'The reason given when the order was rejected or cancelled. Absent otherwise.',
};
S.OrderResource.properties.pendingPrice = {
  type: 'object',
  description:
    'Present while the order is CONFIRMED and waiting for the customer to accept a changed total (PRD 10.5). The customer sends quoteId and quoteHash to POST /orders/{id}/price-acceptance. Payment stays blocked until then.',
  required: ['quoteId', 'quoteHash', 'previousTotalPaise', 'totalPaise', 'lines'],
  properties: {
    quoteId: { type: 'string' },
    quoteHash: { type: 'string' },
    previousTotalPaise: { type: 'integer' },
    totalPaise: { type: 'integer' },
    lines: { type: 'array', items: ref('OrderLineResource') },
  },
  additionalProperties: false,
};
d.paths['/cart'].put.description +=
  ' The cart keeps what the customer wants (address, type, lines); prices are always worked out fresh on read (PRD 10.5). Every line must be eligible for the address and approved type, in the product unit and within its decimal precision; at most 50 lines, one per product and variant. couponCodes (at most 5) are checked now: a code that cannot be used is 422 naming the code and its reasons (draft.23); one that is usable but covers no line yet is kept. expectedVersion, when sent, must match the saved cart (412).';
d.paths['/cart'].get.description +=
  ' 404 CART_NOT_FOUND until the customer has saved a cart. A line with no current price is returned without a price; availability compares the stock on hand with the quantity.';
d.paths['/orders/quote'].post.description +=
  ' Prices every line (409 PRICE_NOT_AVAILABLE when one has none), stores the quote for 15 minutes and answers its hash. billingAddress is not supported in this release step: the registered address is used and a billingAddress is refused with 422 BILLING_ADDRESS_NOT_SUPPORTED. couponCodes (at most 5) are applied in the order sent and each must be usable (422 naming the code and its reasons, draft.23). priceChanged and requiresAcceptance are false on a first quote.';
d.paths['/orders'].post.description +=
  ' Needs a quote that is yours, unused and unexpired, with the matching hash. The lines are priced again; if any price differs from the quote the answer is 409 QUOTE_STALE and nothing is created. Creates the order as PENDING_APPROVAL (it is never auto-approved) and empties the cart. No stock is reserved or deducted. acceptedTermsVersion is stored as sent.';
d.paths['/admin/orders/{id}/approve'].post.description +=
  ' Super Admin or General Manager, PENDING_APPROVAL only. Prices are re-read at approval (PRD 10.5): when they are unchanged the order becomes PAYMENT_PENDING; when they changed it becomes CONFIRMED with pendingPrice and payment stays blocked until the customer accepts. No stock check and no stock movement happens here.';
d.paths['/admin/orders/{id}/reject'].post.description += ' PENDING_APPROVAL only. The reason is stored and shown to the customer.';
d.paths['/orders/{id}/cancel'].post.description +=
  ' The customer may cancel before payment: PENDING_APPROVAL, CONFIRMED or PAYMENT_PENDING with no captured payment. Later changes need management (PRD 12.1).';
d.paths['/orders/{id}/price-acceptance'].post.description +=
  ' Accepts the amounts in pendingPrice exactly as shown: the order takes those lines and total and becomes PAYMENT_PENDING. 409 when there is nothing to accept.';
note(
  'N14 draft.21: OrderResource gains statusReason and pendingPrice; cart, quote, place, approve, reject, cancel and price-acceptance descriptions state the decided behaviour (D-0116)',
);
// ---------------------------------------------------------------- draft.22: coupons (D-0121)
// PRD 15.2 requires, before a coupon can be published, a start and end date, a total redemption cap, a per-customer redemption cap and a
// maximum discount amount. The contract had only a single usageLimit, so two optional properties are added to the request, and the resource
// now returns everything that was entered so an editor can show it.
S.CouponMutationRequest.properties.perCustomerLimit = {
  type: 'integer',
  minimum: 1,
  description: 'How many times one customer may redeem this coupon (PRD 15.2). Required before publish.',
};
S.CouponMutationRequest.properties.maxDiscountPaise = {
  type: 'integer',
  minimum: 1,
  description: 'Largest discount in paise this coupon may give on one order (PRD 15.2). Required before publish.',
};
S.CouponMutationRequest.properties.discountValue.description =
  'PERCENTAGE: basis points (1 to 10000; 1000 = 10%). FIXED_AMOUNT: paise. PRODUCT_SPECIFIC: basis points off the listed products. Other types are not supported yet.';
Object.assign(S.CouponResource.properties, {
  usageLimit: { type: 'integer' },
  perCustomerLimit: { type: 'integer' },
  maxDiscountPaise: { type: 'integer' },
  productIds: { type: 'array', items: { type: 'string' } },
  stackingPolicy: { type: 'string' },
  redeemedCount: { type: 'integer' },
  createdByRole: { type: 'string' },
});
d.paths['/admin/coupons'].post.description +=
  ' Creates a DRAFT. Nothing is assumed: dates, limits, discount and caps are all entered. minimumQuantity and minimumOrderPaise are refused (PRD 15.2: no minimum is required for eligibility).';
d.paths['/admin/coupons/{id}/publish'].post.description +=
  ' Blocked with every missing item listed until the coupon has a supported discount type and value, start and end dates (end after start, not already ended), a total redemption cap, a per-customer cap and a maximum discount.';
d.paths['/admin/coupons/{id}/assign'].post.description +=
  ' Personal assignment to named customers only (customerIds, at most 200). Group targeting belongs on the coupon itself. Marketing may assign one own customer at a time, and only offers made by Super Admin or General Manager.';
note(
  'N15 draft.22: coupons carry perCustomerLimit and maxDiscountPaise and return what was entered; create, publish and assign descriptions state the decided behaviour (D-0121)',
);
// ---------------------------------------------------------------- draft.23: coupons on the cart, quote and order; offer lists; code validation (D-0122)
// An offer has to show the code a customer types, and the stacking policy needs defined values (the contract left it free text).
S.OfferResource.properties.code = {
  type: 'string',
  description: 'The code to type in the cart (a published coupon always has one).',
};
S.CouponMutationRequest.properties.stackingPolicy = {
  type: 'string',
  enum: ['STACKABLE', 'EXCLUSIVE'],
  description: 'STACKABLE: may be combined with other coupons. EXCLUSIVE: must be the only coupon on a basket. Required before publish.',
};
S.CouponResource.properties.stackingPolicy = { type: 'string', enum: ['STACKABLE', 'EXCLUSIVE'] };
d.paths['/cart/coupons/validate'].post.description +=
  ' Checks the codes against the saved cart without changing it (404 CART_NOT_FOUND if there is none) and answers the cart as it would be with exactly these codes. A code that cannot be used is 422 with errors[].path = codes[n] and the reasons in errors[].message (comma separated), for example COUPON_NOT_FOUND, EXPIRED, TOTAL_CAP_REACHED, PER_CUSTOMER_CAP_REACHED, CUSTOMER_TYPE_NOT_TARGETED, PIN_NOT_TARGETED, STACKING_CONFLICT, NO_ELIGIBLE_LINES.';
d.paths['/offers'].get.description +=
  ' Published, unexpired offers aimed at this customer (an offer aimed at another type, PIN, named customer or new customers is not shown) plus offers assigned to the customer. Eligibility is judged for the default address and each approved type. Title and summary follow Accept-Language (hi, otherwise en).';
d.paths['/customers/me/offers'].get.description +=
  ' Same shape as /offers, for the personally assigned offers that are still published and unexpired.';
d.paths['/orders'].post.description +=
  ' Coupons on the quote are checked again; if one has ended, run out or takes off a different amount the answer is 409 QUOTE_STALE. Their uses are counted against the total and per-customer caps in the same transaction (409 COUPON_CAP_REACHED if a cap has just run out). A use is given back if the order is rejected or cancelled before payment, and kept once it is paid (PRD 15.2).';
note(
  'N16 draft.23: OfferResource gains code; stackingPolicy has the values STACKABLE and EXCLUSIVE; coupons are applied on cart, quote and order; code validation and the two offer lists are described (D-0122)',
);
// ---------------------------------------------------------------- draft.24: stock counts; stock exception reads (D-0123, D-0124)
d.paths['/admin/inventory/stock-counts'].post.description =
  'Records the quantities found on the shelf at countedAt (not in the future; 1 to 200 lines, one per product and variant; zero is allowed; the unit must be the product unit and within its decimals). Creates a DRAFT. Stock does not change until the count is reconciled. Requires Idempotency-Key.';
d.paths['/admin/inventory/stock-counts'].get.description =
  'Stock counts, newest first, optionally filtered by status (DRAFT, SUBMITTED, RECONCILED, CANCELLED). Super Admin, General Manager and Assistant Manager.';
d.paths['/admin/inventory/stock-counts/{id}/submit'].post.description =
  'DRAFT to SUBMITTED, with expectedVersion (412 if it moved) and an optional note. The counted quantities cannot be edited; to correct a count, make another. Requires Idempotency-Key.';
d.paths['/admin/inventory/stock-counts/{id}/reconcile'].post.description =
  'SUBMITTED to RECONCILED by someone other than the creator. For each line the expected quantity is the stock on hand now minus every movement posted after countedAt (the books at the count time); the difference is posted as one COUNT_VARIANCE movement per line with a nonzero difference, all in one transaction. A decrease that stock cannot cover is 409 INSUFFICIENT_STOCK and nothing is posted. The resource then shows expectedQuantity and varianceQuantity on each line. Requires Idempotency-Key.';
d.paths['/admin/inventory/exceptions'].get.description +=
  ' Read only in this release step: resolving an exception is not available yet (it needs the refund path). An exception closes when staff move the order back to PROCESSING after the stock is restored, with resolution ADJUST_AND_FULFIL.';
note('N17 draft.24: stock count operations and the stock exception list describe the decided behaviour (D-0123, D-0124)');
// ---------------------------------------------------------------- draft.25: favourites (D-0125)
d.paths['/customers/me/favourites'].get.description =
  'Your favourite products, newest first. Customer only; each customer sees only their own list. Products that were later withdrawn stay listed until removed; the catalogue read decides whether one can still be bought.';
d.paths['/customers/me/favourites/{productId}'].put.description =
  'Idempotent: repeating the call leaves one favourite and returns the original addedAt. The product must be visible to you now (published, visible, in a published category, and served to one of your approved types at one of your active addresses); otherwise 404. At most 200 favourites: 409 FAVOURITES_LIMIT_REACHED.';
d.paths['/customers/me/favourites/{productId}'].delete.description =
  'Removes the favourite. Removing one that is absent, or an unknown product id, is still 204.';
note('N18 draft.25: favourite operations describe the decided behaviour (D-0125)');
// ---------------------------------------------------------------- draft.26: push devices (D-0126)
d.paths['/customers/me/devices'].post.description =
  'Registers this app install for push. Customer only; the device is tied to the signed-in session. The token is write-only: never returned or logged. Registering the same token again updates the same device (still 201); a token held by another customer moves to you (the phone changed hands). At most 10 devices; the oldest registration is dropped to make room. Dropped on logout of that session; logout-all drops all.';
d.paths['/customers/me/devices/{deviceId}'].put.description =
  'Replaces the token of one of your own devices; a device that is not yours is 404.';
d.paths['/customers/me/devices/{deviceId}'].delete.description =
  'Stops push to that device. Idempotent: an absent, unknown or not-yours device id is still 204 (ownership cannot be probed).';
note('N19 draft.26: device operations describe the decided behaviour (D-0126)');
// ---------------------------------------------------------------- draft.27: grievances (D-0127)
// The resource had no place for what the customer wrote besides title and description, nor for the answer they are owed.
Object.assign(S.GrievanceResource.properties, {
  category: { type: 'string', maxLength: 60 },
  priority: { type: 'string', enum: ['LOW', 'NORMAL', 'HIGH', 'URGENT'] },
  orderId: { type: 'string' },
  resolution: { type: 'string', maxLength: 2000 },
});
S.GrievanceResource.properties.status.enum = ['OPEN', 'ACKNOWLEDGED', 'RESOLVED'];
S.GrievanceResource.properties.dueAt.description =
  'The next deadline not yet met: the acknowledgement deadline until acknowledged, then the redress deadline; absent once resolved. The periods are settings that counsel confirms.';
d.paths['/customers/me/grievances'].post.description =
  'Files a complaint. Allowed for Pending, Rejected and Suspended customers too. customerId and pinCodeId are not accepted (the caller is the complainant); orderId, if given, must be one of your own orders; attachments are not supported yet (422). Returns the recorded grievance with its reference number and OPEN status. At most 10 open at once (409 TOO_MANY_OPEN_GRIEVANCES). Requires Idempotency-Key.';
d.paths['/customers/me/grievances'].get.description = 'Your own grievances, newest first.';
d.paths['/customers/me/grievances/{id}'].get.description = 'One of your own grievances; anyone else is 404.';
d.paths['/admin/grievances'].get.description =
  'All grievances, the one due soonest first (resolved ones last). Super Admin, General Manager and Assistant Manager.';
d.paths['/admin/grievances/{id}'].get.description =
  'Detail with the acknowledgement and complaint-copy timestamps and, once resolved, the resolution.';
d.paths['/admin/grievances/{id}/acknowledge'].post.description =
  'OPEN to ACKNOWLEDGED, with expectedVersion (412 if it moved). Records the time, queues the complaint copy by email to the address on the account (complaintCopyIssuedAt is the time it was queued) and moves dueAt to the redress deadline. Super Admin and General Manager.';
d.paths['/admin/grievances/{id}/resolve'].post.description =
  'ACKNOWLEDGED to RESOLVED with the resolution text, which the customer can read. 409 GRIEVANCE_NOT_ACKNOWLEDGED if it has not been acknowledged, 409 GRIEVANCE_CLOSED if already resolved. Requires Idempotency-Key.';
d.paths['/admin/grievances/{id}/escalate'].post.description =
  'Raises the escalation level by one (1 to 3) with a reason that staff can read in the audit trail; 409 MAX_ESCALATION_LEVEL at 3 and 409 GRIEVANCE_CLOSED once resolved.';
note(
  'N20 draft.27: grievance resource gains category, priority, orderId and resolution; status values defined; operations describe the decided behaviour (D-0127)',
);
// ---------------------------------------------------------------- draft.28: privacy requests (D-0128)
// A rejected or partly met request has to tell the person why; the resource had no place for the reason.
S.PrivacyRequestResource.properties.reason = { type: 'string', maxLength: 500 };
S.PrivacyRequestResource.properties.dueAt.description =
  'Set from the PRIVACY_REQUEST_DUE_DAYS setting; absent when no period has been configured (none is assumed).';
S.PrivacyRequestResource.properties.status.description =
  'RECEIVED; IDENTITY_VERIFICATION means identity has been checked and the work has not started; IN_PROGRESS; then FULFILLED, PARTIALLY_FULFILLED or REJECTED. WITHDRAWN is not used yet (there is no operation to withdraw).';
d.paths['/customers/me/privacy-requests'].post.description =
  'Files a request of one of the six types. Allowed for Pending, Rejected and Suspended customers too. consentPurposeCodes is accepted only for CONSENT_WITHDRAWAL (1 to 10 distinct upper-case codes). One open request of each type at a time (409 PRIVACY_REQUEST_ALREADY_OPEN). The platform records and tracks the request; it does not export, correct or erase data by itself. Requires Idempotency-Key.';
d.paths['/customers/me/privacy-requests'].get.description = 'Your own requests, newest first.';
d.paths['/customers/me/privacy-requests/{id}'].get.description =
  'Status and outcome of one of your own requests, including the reason when it was rejected or only partly met; anyone else is 404.';
d.paths['/admin/privacy-requests'].get.description =
  'The queue, due soonest first; requests with no due date follow, oldest first, and finished ones come last. Optional status filter. Super Admin, General Manager and Assistant Manager.';
d.paths['/admin/privacy-requests/{id}'].get.description = 'Detail including the legal-hold flag and the customer id.';
d.paths['/admin/privacy-requests/{id}/process'].post.description =
  'Super Admin only. VERIFY_IDENTITY (RECEIVED to IDENTITY_VERIFICATION), START (only after verification: 409 IDENTITY_NOT_VERIFIED), FULFIL and PARTIALLY_FULFIL (from IN_PROGRESS), REJECT (from any open state). PARTIALLY_FULFIL and REJECT need a reason, which the customer can read; legalHoldReason (only with those two) sets legalHoldApplied; outcomeSummary only when finishing. Any other state is 409 PRIVACY_REQUEST_STATE; a stale expectedVersion is 412. Records that staff did the work; it does not carry it out. Requires Idempotency-Key. Audited.';
note('N21 draft.28: privacy request resource gains reason; operations describe the decided behaviour (D-0128)');
// ---------------------------------------------------------------- draft.29: support tickets (D-0130)
// Defects in v1.0: the two create operations carried list filters as query parameters (status, priority, assigneeUserId), the admin detail
// carried the list's filters and paging, and staff had no way to read the conversation (the admin detail returned the ticket alone).
const only = (op, keep) => {
  op.parameters = (op.parameters ?? []).filter((p) => p.$ref || keep.includes(p.name));
};
only(d.paths['/tickets'].post, []);
only(d.paths['/admin/tickets'].post, []);
only(d.paths['/admin/tickets/{id}'].get, ['id']);
d.paths['/admin/tickets/{id}'].get.responses['200'].content['application/json'].schema = ref('TicketThreadResourceEnvelope');
S.TicketResource.properties.status.description =
  'Built-in defaults until Super Admin publishes a ticket policy: NEW, ASSIGNED, ESCALATED, RESOLVED, REOPENED. Not a fixed enum: the published policy will replace them.';
d.paths['/tickets'].post.description =
  'Raises a ticket. Customers with an Active account. customerId and pinCodeId are not accepted (the caller is the customer); orderId, if given, must be your own order; attachments are not supported yet (422). Starts NEW at level 1. At most 20 open at once (409 TOO_MANY_OPEN_TICKETS). Requires Idempotency-Key.';
d.paths['/tickets'].get.description =
  'Your own tickets, newest first; optional status filter. Tickets made by staff are internal and never listed.';
d.paths['/tickets/{id}'].get.description =
  'Your ticket and its thread, oldest message first. Staff speak in the thread through the resolution text. Assignee and level are internal and not shown. Anyone else, and internal tickets, are 404.';
d.paths['/tickets/{id}/messages'].post.description =
  'Adds your message to the thread (1 to 5000 characters; attachments not supported yet). 409 TICKET_RESOLVED once resolved (start a new ticket), 409 TICKET_THREAD_FULL after 500 messages.';
d.paths['/admin/tickets'].post.description =
  "Creates an internal ticket (the customer never sees it). Optional customerId (Marketing: only customers it onboarded), orderId (needs customerId and must be that customer's), pinCodeId (an existing PIN code). Starts NEW at level 1. Super Admin, General Manager, Assistant Manager and Marketing. Requires Idempotency-Key.";
d.paths['/admin/tickets'].get.description =
  'Tickets, newest first, with optional status, priority and assigneeUserId filters. Super Admin, General Manager and Assistant Manager see all; Marketing sees only the tickets it created.';
d.paths['/admin/tickets/{id}'].get.description =
  'The ticket with assignee, level and customer, and its thread (a change from v1.0, which returned the ticket alone and left staff unable to read the conversation).';
d.paths['/admin/tickets/{id}/assign'].post.description =
  "General Manager and Super Admin. Assigns to an active Assistant Manager, General Manager or Super Admin whose role is at least the ticket's level; escalationLevel (L1, L2, L3) may raise the level but never lower it. Sets ASSIGNED. Not allowed once resolved (409 TICKET_RESOLVED).";
d.paths['/admin/tickets/{id}/escalate'].post.description =
  'L1 Assistant Manager, L2 General Manager, L3 Super Admin (PRD 6.6). toLevel must be higher than the current level (409 LEVEL_NOT_HIGHER); clears the assignee, sets ESCALATED; the reason is audited. A role can act only on tickets at or below its own level.';
d.paths['/admin/tickets/{id}/resolve'].post.description =
  'Sets RESOLVED and records the resolution, which is added to the customer-visible thread as the staff reply. 409 TICKET_RESOLVED if already resolved.';
d.paths['/admin/tickets/{id}/reopen'].post.description =
  'RESOLVED to REOPENED with a reason that is audited (409 TICKET_NOT_RESOLVED otherwise).';
note(
  'N22 draft.29: ticket create operations lose stray query parameters and gain Idempotency-Key; admin detail returns the thread; operations describe the decided behaviour (D-0130)',
);
// ---------------------------------------------------------------- draft.60: the language a person chose follows the account (PRD 17.3; D-0249)
// An account's language was only set when a customer registered; nothing could change it or give it back to another device.
defs({
  MeLanguageRequest: {
    type: 'object',
    required: ['language'],
    properties: { language: { type: 'string', enum: ['en', 'hi'] } },
    additionalProperties: false,
  },
  MeLanguageResult: {
    type: 'object',
    required: ['language'],
    properties: { language: { type: 'string', enum: ['en', 'hi'] } },
    additionalProperties: false,
  },
});
envelope('MeLanguageResult');
add({
  method: 'put',
  path: '/me/language',
  id: 'put_me_language',
  tag: 'Identity',
  summary: "Set the signed-in person's own language",
  desc: "Any signed-in customer or staff member, for their own account only. The choice is returned as preferredLanguage by sign-in and GET /me, so another device can use it, and messages to the person are written in it. It does not change the account's version. Staff sessions send the CSRF header as for any other write.",
  sec: 'cust',
  req: 'MeLanguageRequest',
  res: 'MeLanguageResult',
});
d.paths['/me/language'].put.security = [{ bearerAuth: [] }, { adminSession: [] }];
note('N49 draft.60: PUT /me/language; UserResource.preferredLanguage (D-0249)');
// ---------------------------------------------------------------- draft.59: allowed types and pricing class after approval (PRD 7.5, 10.1; D-0245)
// Both could only be set while approving a registration. PRD 7.5 gives the Super Admin the account's allowed types afterwards too.
defs({
  CustomerClassificationRequest: {
    type: 'object',
    required: ['approvedCustomerTypes', 'pricingClassId', 'reason', 'expectedVersion'],
    properties: {
      approvedCustomerTypes: {
        type: 'array',
        minItems: 1,
        maxItems: 4,
        uniqueItems: true,
        items: { type: 'string', enum: ['TRADER', 'RESTAURANT', 'SHOP_OWNER', 'CUSTOMER'] },
      },
      pricingClassId: { type: ['string', 'null'], pattern: '^[0-9a-f]{24}$', description: 'null removes the account class.' },
      reason: { type: 'string', minLength: 5, maxLength: 500 },
      expectedVersion: { type: 'integer', minimum: 1 },
    },
    additionalProperties: false,
  },
});
add({
  method: 'put',
  path: '/admin/customers/{id}/classification',
  id: 'put_admin_customers_id_classification',
  tag: 'Administration',
  summary: "Set an approved customer's allowed types and pricing class",
  desc: "Super Admin only, with a recent second step. Replaces the account's allowed end-user types and its pricing class. Audited with the reason; nothing is sent to the customer. Orders already placed keep their type; a waiting order placed under a removed type cannot be approved. 409 CUSTOMER_NOT_APPROVED for a registration that was never approved; 412 when the record changed.",
  sec: 'admin',
  req: 'CustomerClassificationRequest',
  res: 'CustomerResource',
  params: ['id'],
  roles: ['SUPER_ADMIN'],
  extraErr: [412],
});
note('N48 draft.59: PUT /admin/customers/{id}/classification (D-0245)');
// ---------------------------------------------------------------- draft.58: the WhatsApp click-to-chat destination (PRD 17.4; D-0243)
// The Super Admin configures one business WhatsApp number in the portal; the app needs to read it. Nothing could: settings are
// management-only. The number is public by nature (it is what a customer is asked to message), so the read is public.
defs({
  AppContactResource: {
    type: 'object',
    required: ['whatsapp'],
    properties: {
      whatsapp: {
        type: ['object', 'null'],
        required: ['number', 'message'],
        properties: {
          number: { type: 'string', pattern: '^\\+[1-9][0-9]{9,14}$', description: 'International form, with + and the country code.' },
          message: {
            type: 'object',
            required: ['en'],
            properties: { en: { type: 'string' }, hi: { type: 'string' } },
            additionalProperties: false,
          },
        },
        additionalProperties: false,
        description: 'null while no number has been saved: the app shows no WhatsApp button.',
      },
    },
    additionalProperties: false,
  },
});
envelope('AppContactResource');
add({
  method: 'get',
  path: '/contact',
  id: 'get_contact',
  tag: 'Catalogue',
  summary: 'Read the business contact channel',
  desc: 'Public. The WhatsApp click-to-chat number and the one-line message a chat starts with (setting WHATSAPP_CONTACT, set by the Super Admin). Limit: 600 requests per minute per address.',
  sec: 'pub',
  res: 'AppContactResource',
});
d.paths['/admin/settings/{key}'].patch.description +=
  ' WHATSAPP_CONTACT: { number: "+<country code><number>", message: { en, hi? } }, one line of at most 200 characters each (Super Admin only; PRD 17.4).';
note('N47 draft.58: GET /contact (public) and the WHATSAPP_CONTACT setting (D-0243)');
// ---------------------------------------------------------------- draft.61: where and when an order is collected (PRD 12.5; D-0252)
S.AppContactResource.properties.pickup = {
  type: 'object',
  required: ['hours'],
  properties: {
    hours: {
      type: 'object',
      required: ['opens', 'closes'],
      properties: {
        opens: { type: 'string', pattern: '^([01][0-9]|2[0-3]):[0-5][0-9]$' },
        closes: { type: 'string', pattern: '^([01][0-9]|2[0-3]):[0-5][0-9]$' },
      },
      additionalProperties: false,
      description: 'India time. 10:00 to 18:00 (PRD 3.1) until the Super Admin saves PICKUP_HOURS.',
    },
    place: {
      type: 'object',
      required: ['name', 'address'],
      properties: { name: { type: 'string' }, address: { type: 'string' } },
      additionalProperties: false,
      description: 'The farm location. Absent until the Super Admin has saved it as validated.',
    },
  },
  additionalProperties: false,
};
d.paths['/admin/settings/{key}'].patch.description +=
  ' PICKUP_HOURS: { opens: "HH:MM", closes: "HH:MM" }, opens before closes (Super Admin only; PRD 12.5).';
note('N50 draft.61: GET /contact also answers pickup (hours and the validated farm location) and the PICKUP_HOURS setting (D-0252)');
// ---------------------------------------------------------------- draft.62: staff can search customers and orders (D-0253)
for (const [path, what] of [
  ['/admin/customers', 'Part of a name or business name; part of an e-mail address (with @); or at least 4 digits of a mobile number.'],
  ['/admin/orders', 'Part of an order number.'],
]) {
  const op = d.paths[path].get;
  must(op, `no list operation at ${path}`);
  op.parameters = [
    ...(op.parameters ?? []),
    {
      name: 'q',
      in: 'query',
      required: false,
      schema: { type: 'string', minLength: 2, maxLength: 60 },
      description: `${what} Plain text, 2 to 60 characters; the caller's own record scope still applies.`,
    },
  ];
}
note('N51 draft.62: q on GET /admin/customers and GET /admin/orders (D-0253)');
// ---------------------------------------------------------------- draft.63: exceptional closure dates (PRD 3.2, 12.5; D-0256)
Object.assign(S.AppContactResource.properties.pickup.properties, {
  closedOn: {
    type: 'array',
    items: { type: 'string', format: 'date' },
    description: 'Days the farm is closed, today (India) or later. Absent when there are none. Orders can still be submitted.',
  },
  notice: {
    type: 'object',
    required: ['en'],
    properties: { en: { type: 'string' }, hi: { type: 'string' } },
    additionalProperties: false,
    description: 'The message for customers about those closures.',
  },
});
d.paths['/admin/settings/{key}'].patch.description +=
  ' FARM_CLOSURES: { dates: ["YYYY-MM-DD"] (at most 60), note: { en?, hi? } } (Super Admin only; PRD 3.2).';
note('N52 draft.63: GET /contact also answers closedOn and notice; the FARM_CLOSURES setting (D-0256)');
// ---------------------------------------------------------------- draft.64: support request categories (PRD 18.1; D-0257)
S.AppContactResource.properties.ticketCategories = {
  type: 'array',
  minItems: 1,
  maxItems: 12,
  items: {
    type: 'object',
    required: ['en'],
    properties: { en: { type: 'string', maxLength: 60 }, hi: { type: 'string', maxLength: 60 } },
    additionalProperties: false,
  },
  description: 'The categories to offer on a new support request; send the English name. Absent until the Super Admin saves them.',
};
d.paths['/admin/settings/{key}'].patch.description +=
  ' TICKET_CATEGORIES: { categories: [{ en, hi? }] }, 1 to 12, up to 60 characters each, no repeats (Super Admin only; PRD 18.1).';
note('N53 draft.64: GET /contact also answers ticketCategories; the TICKET_CATEGORIES setting (D-0257)');
// D-0259: what an Assistant Manager does not see (PRD 6.3, 6.4).
must(d.paths['/admin/settings/{key}']?.patch, 'settings save operation missing');
d.paths['/admin/settings/{key}'].patch.description =
  `${d.paths['/admin/settings/{key}'].patch.description ?? ''}\n\nKey \`AM_MASKING\` (Super Admin, needs step-up): \`{fields}\` from MOBILE, EMAIL, ADDRESS, GSTIN. Those details are masked in every response a management operation gives an Assistant Manager.`.trim();
note('N54 draft.65: AM_MASKING setting; masked details for Assistant Managers (D-0259)');
// ---------------------------------------------------------------- draft.57: read the Marketing PIN assignments, and remove an end date (D-0237)
// D-0105 recorded that nothing could list or read an assignment, so no screen could show or change one. effectiveTo could only be replaced,
// so access that had ended could not be given back without inventing an end date.
defs({
  MarketingPinAssignmentResource: {
    type: 'object',
    required: ['id', 'marketingUserId', 'pinCodeIds', 'pins', 'effectiveFrom', 'status', 'version'],
    properties: {
      id: { type: 'string' },
      marketingUserId: { type: 'string' },
      pinCodeIds: { type: 'array', items: { type: 'string' } },
      pins: {
        type: 'array',
        items: {
          type: 'object',
          required: ['id', 'code', 'active'],
          properties: { id: { type: 'string' }, code: { type: 'string' }, nameEn: { type: 'string' }, active: { type: 'boolean' } },
          additionalProperties: false,
        },
      },
      effectiveFrom: { ...dt },
      effectiveTo: { type: ['string', 'null'], format: 'date-time' },
      status: { type: 'string', enum: ['SCHEDULED', 'ACTIVE', 'ENDED'] },
      version: { ...ev },
    },
    additionalProperties: false,
  },
});
pageEnvelope('MarketingPinAssignmentResource');
S.MarketingPinAssignmentRequest.properties.effectiveTo = {
  type: ['string', 'null'],
  format: 'date-time',
  description: 'Left out on a change: the stored end stays. null: no end date.',
};
add({
  method: 'get',
  path: '/admin/marketing-pin-assignments',
  id: 'get_admin_marketing_pin_assignments',
  tag: 'Administration',
  summary: 'List the Marketing PIN assignments',
  desc: 'Super Admin only. One entry per Marketing user who has ever been assigned PIN codes, with the codes, the period and the state now. Stable order: id asc.',
  sec: 'admin',
  res: 'MarketingPinAssignmentResource',
  list: true,
  roles: SA,
  q: [{ name: 'marketingUserId', in: 'query', required: false, schema: { type: 'string' } }],
});
note('N46 draft.57: GET /admin/marketing-pin-assignments; effectiveTo null removes the end date (D-0237)');
// ---------------------------------------------------------------- draft.56: switch a place back on and reactivate its customers in one save (D-0218)
// D-0214 made this two calls (PATCH, then POST reactivate-customers). The PATCH now takes the ticked customers and the reason, so the
// switch-on and the reactivations commit together or not at all.
Object.assign(S.GeoNodeRequest.properties, {
  alsoReactivateCustomerIds: {
    type: 'array',
    minItems: 1,
    maxItems: 500,
    uniqueItems: true,
    items: { type: 'string', pattern: '^[a-f0-9]{24}$' },
    description:
      'Only on a PATCH that switches a Taluka or PIN code from INACTIVE to ACTIVE. Ids from the reactivation preview of customers this place deactivated, to be reactivated in the same transaction. Needs alsoReactivateReason and a recent critical re-authentication (403 STEP_UP_REQUIRED otherwise; a PATCH without this field needs none). All or none: if any customer cannot come back (422 REACTIVATE_NOT_ALLOWED) or a place above is still off (409 GEO_PLACE_NOT_ACTIVE) the place is NOT switched on either. 422 ALSO_REACTIVATE_NOT_APPLICABLE when the change does not switch such a place on. Not accepted on create.',
  },
  alsoReactivateReason: {
    type: 'string',
    minLength: 3,
    maxLength: 500,
    description: 'Required with alsoReactivateCustomerIds; kept in the audit trail of the place and of each customer.',
  },
});
note('N45 draft.56: GeoNodeRequest.alsoReactivateCustomerIds and alsoReactivateReason, one-step place reactivation (D-0218)');
// ---------------------------------------------------------------- draft.55: correct the e-mail of a staff account that has not activated (D-0216)
// PATCH /admin/users/{id} refuses an e-mail change (EMAIL_CHANGE_NEEDS_VERIFICATION_FLOW). For an account still waiting for its first
// activation the e-mailed link is the verification, so the address can be corrected and the link sent again in one step.
defs({
  StaffEmailChangeRequest: {
    type: 'object',
    required: ['email'],
    properties: { email: { type: 'string', format: 'email', maxLength: 254 } },
    additionalProperties: false,
  },
});
add({
  method: 'post',
  path: '/admin/users/{id}/email',
  id: 'post_admin_users_id_email',
  tag: 'User administration',
  summary: 'Correct the e-mail of a staff account that has not activated',
  desc: 'Only for a staff member whose status is PENDING_ACTIVATION (409 NOT_PENDING_ACTIVATION for anyone else; an active person changes nothing here). The address is replaced, the unused link stops working and a new one is e-mailed to the NEW address only; the link is never returned and the old address is not written to. 422 EMAIL_NOT_VALID for a bad address and 422 EMAIL_UNCHANGED when it is the one already held; 409 USER_DETAILS_IN_USE when another account has it. Super Admin, or a General Manager for roles below General Manager (403 otherwise). Requires Idempotency-Key and a recent critical re-authentication. The audit event holds both addresses in masked form.',
  sec: 'admin',
  req: 'StaffEmailChangeRequest',
  res: 'UserResource',
  params: ['id'],
  roles: SAGM,
});
note('N44 draft.55: a waiting staff account gets its e-mail corrected and a new link, post_admin_users_id_email (D-0216)');
// ---------------------------------------------------------------- draft.54: the customer reads back their own optional details (D-0215)
// PATCH /customers/me can change the alternate mobile, GSTIN and additional information, but GET /customers/me never returned them, so
// the app could not show what it had saved. They are now returned to the customer only (staff views leave them out).
Object.assign(S.CustomerResource.properties, {
  alternateMobile: {
    type: 'string',
    description:
      "Only in the customer's own view (GET and PATCH /customers/me): the alternate mobile number as +91 and ten digits. Absent when none was given.",
  },
  gstin: {
    type: 'string',
    description:
      "Only in the customer's own view: the GSTIN they gave (15 capital letters and digits, shape checked only). Absent when none was given.",
  },
  additionalInformation: {
    type: 'string',
    maxLength: 1000,
    description: "Only in the customer's own view: the extra note they gave. Absent when none was given.",
  },
});
note('N43 draft.54: CustomerResource gains alternateMobile, gstin and additionalInformation, returned to the customer only (D-0215)');
// ---------------------------------------------------------------- draft.53: switching a Taluka or PIN code back on, with its customers (D-0214)
// A cascade (D-0208) records which place deactivated each customer. After the place is switched back on (an ordinary PATCH), the Super
// Admin reviews those customers and reactivates the ones chosen. Super Admin only, with a recent second step.
defs({
  GeoReactivationPreview: {
    type: 'object',
    required: ['level', 'placeActive', 'chainActive', 'customers', 'notReactivatable', 'tooMany'],
    properties: {
      level: { type: 'string', enum: ['TALUKA', 'PIN_CODE'] },
      placeActive: { type: 'boolean' },
      chainActive: {
        type: 'boolean',
        description:
          'True when every place above this one is active (the place itself is switched on by the same save). Customers can be reactivated only then.',
      },
      customers: {
        type: 'array',
        maxItems: 500,
        description: 'Customers this place deactivated who can come back (they were approved), by name.',
        items: {
          type: 'object',
          required: ['id', 'fullName'],
          properties: { id: { type: 'string' }, fullName: { type: 'string' } },
          additionalProperties: false,
        },
      },
      notReactivatable: {
        type: 'integer',
        minimum: 0,
        description: 'Customers this place deactivated who were never approved and so cannot be reactivated this way.',
      },
      tooMany: {
        type: 'boolean',
        description: 'True when more than 500 customers were deactivated by this place; only the first 500 can be handled here.',
      },
    },
    additionalProperties: false,
  },
  GeoReactivateCustomersRequest: {
    type: 'object',
    required: ['customerIds', 'reason'],
    properties: {
      customerIds: { type: 'array', minItems: 1, maxItems: 500, uniqueItems: true, items: { type: 'string', pattern: '^[a-f0-9]{24}$' } },
      reason: { type: 'string', minLength: 3, maxLength: 500 },
    },
    additionalProperties: false,
  },
  GeoReactivateCustomersResult: {
    type: 'object',
    required: ['reactivated'],
    properties: { reactivated: { type: 'integer', minimum: 0 } },
    additionalProperties: false,
  },
});
envelope('GeoReactivationPreview');
envelope('GeoReactivateCustomersResult');
add({
  method: 'get',
  path: '/admin/geo/nodes/{id}/reactivation-preview',
  id: 'get_admin_geo_nodes_id_reactivation_preview',
  tag: 'Administration',
  summary: 'Review the customers a Taluka or PIN code switched off',
  desc: 'Lists, by name, the customers whose account was deactivated by this Taluka or PIN code (not those deactivated by hand or by another place), whether the place and every place above it are active, and how many cannot come back. Only a Taluka or a PIN code (422 otherwise); an unknown place answers 404. Read only. Super Admin only.',
  sec: 'admin',
  res: 'GeoReactivationPreview',
  params: ['id'],
  roles: ['SUPER_ADMIN'],
});
add({
  method: 'post',
  path: '/admin/geo/nodes/{id}/reactivate-customers',
  id: 'post_admin_geo_nodes_id_reactivate_customers',
  tag: 'Administration',
  summary: 'Reactivate customers a Taluka or PIN code switched off',
  desc: 'Reactivates the listed customers, all or none. Each must have been deactivated by this very place and must have been approved (422 REACTIVATE_NOT_ALLOWED otherwise, nothing changes). The place and every place above it must be active (409 GEO_PLACE_NOT_ACTIVE). Each customer gets the reactivation e-mail; their held orders stay on hold for staff to resume (D-0208). Needs a recent second step. Super Admin only.',
  sec: 'admin',
  req: 'GeoReactivateCustomersRequest',
  res: 'GeoReactivateCustomersResult',
  params: ['id'],
  roles: ['SUPER_ADMIN'],
});
note(
  'N42 draft.53: review and reactivate the customers a Taluka or PIN code switched off, get_admin_geo_nodes_id_reactivation_preview and post_admin_geo_nodes_id_reactivate_customers (D-0214)',
);
// ---------------------------------------------------------------- draft.52: choose kept customers to deactivate as well (D-0213)
// Switching a Taluka or PIN code off keeps customers who have an active address elsewhere (D-0208). The Super Admin may pick some of
// them (shown in the preview) to be deactivated too. Only on a PATCH that switches a Taluka or PIN code off.
S.GeoNodeRequest.properties.alsoDeactivateCustomerIds = {
  type: 'array',
  maxItems: 50,
  uniqueItems: true,
  items: { type: 'string', pattern: '^[a-f0-9]{24}$' },
  description:
    'Only on a PATCH that switches a Taluka or PIN code off. Ids of customers who live there AND have an active address elsewhere (the kept customers in the deactivation preview) who are to be deactivated as well. 422 (path alsoDeactivateCustomerIds, message ALSO_DEACTIVATE_NOT_APPLICABLE) when the change does not switch such a place off, 422 (message ALSO_DEACTIVATE_NOT_ALLOWED) when a listed customer is not one of the kept customers of that place. Not accepted on create.',
};
note('N41 draft.52: GeoNodeRequest.alsoDeactivateCustomerIds, the Super Admin picks kept customers to deactivate with a place (D-0213)');
// ---------------------------------------------------------------- draft.50: a customer changes their own password (D-0210)
// The contract had only the e-mailed reset link. A signed-in customer can now change the password in the app with the current one.
defs({
  PasswordChangeRequest: {
    type: 'object',
    required: ['currentPassword', 'newPassword'],
    properties: {
      currentPassword: { type: 'string', minLength: 1, maxLength: 256 },
      newPassword: { type: 'string', minLength: 12, maxLength: 256 },
    },
    additionalProperties: false,
  },
});
add({
  method: 'post',
  path: '/customers/me/password',
  id: 'post_customers_me_password',
  tag: 'Customers',
  summary: 'Change my password',
  desc: 'The signed-in customer changes the password. The current password must be right (422 CURRENT_PASSWORD_WRONG; repeated wrong answers lock sign-in like wrong sign-in attempts do, and a locked account answers the same). The new one must pass the password rules and differ from the current one (422 PASSWORD_REJECTED). Every other signed-in device is signed out; this one stays signed in. The customer is told by e-mail that the password changed, never the password. Available to Pending, Rejected and Suspended customers too. Answers 204.',
  sec: 'cust',
  req: 'PasswordChangeRequest',
  status: '204',
  scope: 'customer-owned',
});
note('N39 draft.50: a customer changes their own password, post_customers_me_password (D-0210)');
// ---------------------------------------------------------------- draft.49: what switching a Taluka or PIN code off would do (D-0209)
// PRD 8.3 switches off the customers who live only in a Taluka or PIN code that is deactivated. Before confirming, the Super Admin sees
// who would be switched off and who is kept because they have an active address elsewhere. Read only: it changes nothing.
defs({
  GeoDeactivationPreview: {
    type: 'object',
    required: ['level', 'toDeactivate', 'keptWithOtherAddress', 'notActive', 'pendingOrders', 'tooMany', 'keptCustomers'],
    properties: {
      level: { type: 'string', enum: ['TALUKA', 'PIN_CODE'] },
      toDeactivate: {
        type: 'integer',
        minimum: 0,
        description: 'Active or Suspended customers whose only active addresses are in this place.',
      },
      keptWithOtherAddress: {
        type: 'integer',
        minimum: 0,
        description: 'Customers who live here and also have an active address elsewhere. They are kept.',
      },
      notActive: {
        type: 'integer',
        minimum: 0,
        description: 'Customers here who are waiting, rejected or already deactivated. Nothing to switch off.',
      },
      pendingOrders: {
        type: 'boolean',
        description: 'True when orders for this place are still pending. The change is then refused with 409.',
      },
      tooMany: { type: 'boolean', description: 'True when more than 500 customers live here. The change is then refused with 409.' },
      keptCustomers: {
        type: 'array',
        maxItems: 50,
        description: 'Up to 50 of the kept customers, so the Super Admin can review them.',
        items: {
          type: 'object',
          required: ['id', 'fullName', 'otherAddresses'],
          properties: {
            id: { type: 'string' },
            fullName: { type: 'string' },
            otherAddresses: { type: 'integer', minimum: 1 },
          },
          additionalProperties: false,
        },
      },
    },
    additionalProperties: false,
  },
});
envelope('GeoDeactivationPreview');
add({
  method: 'get',
  path: '/admin/geo/nodes/{id}/deactivation-preview',
  id: 'get_admin_geo_nodes_id_deactivation_preview',
  tag: 'Administration',
  summary: 'Preview switching a Taluka or PIN code off',
  desc: 'Counts the customers who would be deactivated and lists those kept because they have an active address elsewhere. Only a Taluka or a PIN code can be previewed (422 otherwise); an unknown place answers 404. Read only. Super Admin only, because it names customers.',
  sec: 'admin',
  res: 'GeoDeactivationPreview',
  params: ['id'],
  roles: ['SUPER_ADMIN'],
});
note(
  'N38 draft.49: preview of the customers a Taluka or PIN code deactivation would switch off, get_admin_geo_nodes_id_deactivation_preview (D-0209)',
);
// ---------------------------------------------------------------- draft.48: customer account status (D-0207)
// PRD 7.4 lists Suspended and Deactivated customer states and 7.6 lets Super Admin and General Manager deactivate and reactivate users,
// but the contract had operations for management accounts only. Three operations change a customer's account status. They reuse the
// management accounts' request (a reason and the version the person saw); the version is the customer's own, as in GET /admin/customers/{id}.
for (const [verb, what] of [
  [
    'suspend',
    'Suspend a customer. An Active customer becomes Suspended: signed out everywhere, no catalogue, cart or orders, but sign-in, grievance and privacy requests stay available (PRD 7.4). 409 when the customer is not Active.',
  ],
  [
    'deactivate',
    'Deactivate a customer. An Active or Suspended customer becomes Deactivated: signed out everywhere and no access at all (PRD 7.4, 7.6). 409 when the customer is not Active or Suspended.',
  ],
  [
    'reactivate',
    'Reactivate a customer. A Suspended or Deactivated customer who was approved becomes Active again. 409 for a customer who was never approved. Needs a recent second step.',
  ],
])
  add({
    method: 'post',
    path: `/admin/customers/{id}/${verb}`,
    id: `post_admin_customers_id_${verb}`,
    tag: 'Administration',
    summary: `${verb[0].toUpperCase()}${verb.slice(1)} a customer account`,
    desc: `${what} A reason is required and audited; the customer is told by e-mail that the status changed, never the reason. Open orders are not cancelled by this operation.`,
    sec: 'admin',
    req: 'UserStatusChangeRequest',
    res: 'CustomerResource',
    params: ['id'],
    roles: SAGM,
    extraErr: [412],
  });
note('N37 draft.48: customer suspend, deactivate and reactivate, three operations on /admin/customers/{id} (D-0207)');

// ---------------------------------------------------------------- draft.47: the staff notification inbox (D-0205)
// PRD 17.5 sends in-app notices to staff too (order awaiting review, ticket escalated, low stock). The customer inbox is customer-only, so
// staff get two operations of their own: list the signed-in staff member's notices and mark one read. The notice has the same shape as the
// customer's; its link is a management-portal path. Self operations: nobody reads another person's notices.
defs({
  AdminNotificationResource: {
    type: 'object',
    required: ['id', 'title', 'channel', 'read', 'createdAt'],
    properties: {
      id: { type: 'string' },
      title: ref('BilingualText'),
      body: ref('BilingualText'),
      channel: { type: 'string', enum: ['IN_APP'] },
      read: { type: 'boolean' },
      createdAt: { ...dt },
      actionUrl: {
        type: 'string',
        maxLength: 300,
        pattern: '^/portal/(orders|tickets)/[A-Za-z0-9_-]{1,64}$|^/portal/inventory$',
        description:
          'The management-portal page the notice is about: /portal/orders/{id}, /portal/tickets/{id} or /portal/inventory. Absent when there is none. The portal follows only these forms.',
      },
    },
    additionalProperties: false,
  },
});
pageEnvelope('AdminNotificationResource');
add({
  method: 'get',
  path: '/admin/notifications',
  id: 'get_admin_notifications',
  tag: 'Notifications',
  summary: 'Staff notification inbox',
  desc: "The signed-in staff member's own in-app notices, newest first. Notices go to the active Super Admin and General Manager; every other role gets an empty list. Optional unreadOnly. A notice is written only when the Super Admin has switched its event on for in-app and published its wording.",
  sec: 'admin',
  res: 'AdminNotificationResource',
  list: true,
  q: [{ name: 'unreadOnly', in: 'query', schema: { type: 'boolean' } }],
});
add({
  method: 'post',
  path: '/admin/notifications/{id}/read',
  id: 'post_admin_notifications_id_read',
  tag: 'Notifications',
  summary: 'Mark a staff notice read',
  desc: "Marks one of the signed-in staff member's own notices read. Reading twice is harmless. Another person's notice, or none, answers 404.",
  sec: 'admin',
  params: ['id'],
  status: '204',
});
note('N36 draft.47: staff notification inbox, two new operations get_admin_notifications and post_admin_notifications_id_read (D-0205)');
// ---------------------------------------------------------------- draft.51: a staff notice may open a complaint (D-0211)
// A complaint that is escalated now notifies staff, and the notice opens /portal/grievances/{id}.
must(S.AdminNotificationResource && S.AdminNotificationResource.properties.actionUrl, 'staff notification actionUrl exists');
S.AdminNotificationResource.properties.actionUrl.pattern = '^/portal/(orders|tickets|grievances)/[A-Za-z0-9_-]{1,64}$|^/portal/inventory$';
S.AdminNotificationResource.properties.actionUrl.description =
  'The management-portal page the notice is about: /portal/orders/{id}, /portal/tickets/{id}, /portal/grievances/{id} or /portal/inventory. Absent when there is none. The portal follows only these forms.';
note('N40 draft.51: staff notice links may open a complaint, /portal/grievances/{id} (D-0211)');
// ---------------------------------------------------------------- draft.46: what a notification link may hold (D-0202)
// The owner (2026-12-21): a notification opens its own subject. NotificationResource.actionUrl was a bare string with no stated values, so
// the app could not know where to go. It is now one of a fixed set of in-app links; anything else is not followed by the app.
must(S.NotificationResource && S.NotificationResource.properties.actionUrl, 'notification actionUrl exists');
S.NotificationResource.properties.actionUrl = {
  type: 'string',
  maxLength: 300,
  pattern: '^app:/(orders|tickets|grievances)/[A-Za-z0-9_-]{1,64}$|^app:/(orders|offers|favourites|support)$',
  description:
    'Where the app goes when the notice is opened: app:/orders/{id}, app:/tickets/{id}, app:/grievances/{id}, or the lists app:/orders, app:/offers, app:/favourites, app:/support. The id is the subject the notice is about and belongs to the recipient. Absent when the notice has no subject. The app follows only these forms.',
};
note(
  'N35 draft.46: NotificationResource.actionUrl is limited to a fixed set of in-app links (pattern and description); no operation or required field changes (D-0202)',
);
// ---------------------------------------------------------------- draft.45: an order can carry the buyer's GSTIN (D-0192)
// PRD 12.1 says checkout captures GST information where applicable. The owner (2026-12-19): capture a GSTIN at checkout, never mandatory.
// The quote request gains an optional gstin (checked for shape only: 15 capital letters and digits; no checksum is claimed) and the order
// keeps it as buyerGstin so an invoice can use what was given for that order. A quote with none leaves the order without one.
must(S.OrderQuoteRequest && S.OrderResource, 'order quote request and order schemas exist');
S.OrderQuoteRequest.properties.gstin = {
  type: 'string',
  pattern: '^[0-9A-Z]{15}$',
  description:
    'The buyer GSTIN for this order. Optional. Only the shape is checked (15 capital letters and digits); 422 GSTIN_NOT_VALID otherwise.',
};
S.OrderResource.properties.buyerGstin = {
  type: 'string',
  description: 'The GSTIN the customer gave when placing the order. Absent when none was given.',
};
note(
  'N34 draft.45: OrderQuoteRequest gains an optional gstin and OrderResource an optional buyerGstin; no operation or required field changes (D-0192)',
);
// ---------------------------------------------------------------- draft.44: cart and order lines say which option was chosen (D-0191)
// The customer app's cart and order screens (M12, M13, M15) show "Live bird, Large" for a line. The server already knows the option name (a cart
// reads it from the product, an order keeps it with the line when it is placed) but neither CartLineResource nor OrderLineResource carried it, so a
// client could only show an id. One optional field is added to each; nothing that existed changes, and a line with no option has none.
must(S.CartLineResource && S.OrderLineResource, 'cart and order line schemas exist');
S.CartLineResource.properties.variantName = ref('BilingualText');
S.OrderLineResource.properties.variantName = ref('BilingualText');
note(
  'N33 draft.44: CartLineResource and OrderLineResource gain an optional variantName (the chosen option, in English and Hindi); no operation or required field changes (D-0191)',
);
// ---------------------------------------------------------------- draft.43: Super Admin can require two-step verification of Assistant Manager and Marketing (D-0190)
// PRD 7.2: "MFA is mandatory for Super Admin and General Manager. MFA for Assistant Manager and Marketing Team can be enabled by Super Admin."
// The account flag existed but no operation set it, so the second half of that sentence could not be done. One operation switches it, and the
// user resource says (to Super Admin only) whether the rule applies and whether the person has set an authenticator up.
defs({
  MfaRequirementRequest: {
    type: 'object',
    required: ['required', 'reason'],
    properties: {
      required: {
        type: 'boolean',
        description:
          'true: the person must set up an authenticator app at their next sign-in and use it at every sign-in after that. false: stop requiring it; refused while the person has an authenticator set up (reset it first).',
      },
      reason: {
        ...reasonReq,
        description: 'Why the rule is being changed. Kept in the audit event; not sent to the person.',
      },
    },
    additionalProperties: false,
  },
});
Object.assign(S.UserResource.properties, {
  preferredLanguage: {
    type: 'string',
    enum: ['en', 'hi'],
    description:
      'Only for the signed-in person, in sign-in answers and GET /me: the language saved on the account. Absent when none was saved.',
  },
  mfaRequired: {
    type: 'boolean',
    description:
      'Management users only, and only in the answers Super Admin gets from the staff list, one staff member, an edit, deactivate, reactivate and the switch itself. Absent for every other caller, in /me, and in the answers to inviting a staff member or sending a new link. True when the person must use two-step verification: always for SUPER_ADMIN and GENERAL_MANAGER, and for ASSISTANT_MANAGER and MARKETING when Super Admin switched it on.',
  },
  mfaEnrolled: {
    type: 'boolean',
    description:
      'Management users only, and only where mfaRequired is shown. True when the person has an authenticator app set up. A person with a rule but no authenticator is taken to set-up at their next sign-in.',
  },
});
add({
  method: 'post',
  path: '/admin/users/{id}/mfa/requirement',
  id: 'post_admin_users_id_mfa_requirement',
  tag: 'User administration',
  summary: 'Require or stop requiring two-step verification for a staff member',
  desc: 'Super Admin switches two-step verification on or off for an ASSISTANT_MANAGER or MARKETING user (PRD 7.2). Switching it ON ends every session of that person (they sign in again with the password and are taken straight to authenticator set-up before doing anything else), queues a notice e-mail to an active person, and writes an audit event with the reason; a person who has not activated yet is simply set up at their first sign-in. Switching it OFF is refused while the person has an authenticator set up (409 MFA_ENROLLED: reset it first with POST /admin/users/{id}/mfa/reset), because the authenticator would still be asked for; otherwise it also ends every session of that person, queues a notice and is audited (the PRD says only that it can be enabled; switching off again is an addition, D-0190). SUPER_ADMIN and GENERAL_MANAGER always use it, so 409 MFA_ALWAYS_REQUIRED for them in either direction; 409 ACCOUNT_NOT_IN_USE unless the account is ACTIVE or PENDING_ACTIVATION. Asking for the state the person is already in answers 200 and changes nothing (no audit event, no version change). 404 when the id is not a management user. Requires Idempotency-Key and a recent critical re-authentication.',
  sec: 'admin',
  req: 'MfaRequirementRequest',
  res: 'UserResource',
  params: ['id'],
  roles: SA,
});
note(
  'N32 draft.43: new operation post_admin_users_id_mfa_requirement (Super Admin switches two-step verification on or off for Assistant Manager and Marketing); UserResource gains mfaRequired and mfaEnrolled, shown only to Super Admin (D-0190)',
);
// ---------------------------------------------------------------- draft.42: staff can recover a forgotten password by an e-mailed link (D-0189)
// PRD 7.2: "Forgotten-password reset uses a single-use, expiring reset link to the verified email." The customer reset refuses management
// accounts (D-0093), and the "documented admin process" it pointed to did not exist, so a staff member who forgot a password had no way back.
// Two public operations: ask for a link (the same answer for every address) and choose a new password with it. Limits and the 30-minute
// lifetime are the numbers the owner accepted for customers (D-0082). No session is created; Super Admin and General Manager still need the
// authenticator at the next sign-in.
defs({
  AdminPasswordResetRequest: {
    type: 'object',
    required: ['resetToken', 'newPassword'],
    properties: {
      resetToken: {
        type: 'string',
        minLength: 32,
        maxLength: 512,
        writeOnly: true,
        description: 'The value after "#token=" in the e-mailed link. Single use, expires, never logged.',
      },
      newPassword: { type: 'string', minLength: 14, maxLength: 256, writeOnly: true },
    },
    additionalProperties: false,
    description: 'A staff member chooses a new password with the e-mailed link. Every management role needs at least 14 characters.',
  },
  AdminPasswordResetResource: {
    type: 'object',
    required: ['reset'],
    properties: { reset: { type: 'boolean', description: 'Always true on success.' } },
    additionalProperties: false,
  },
});
envelope('AdminPasswordResetResource');
add({
  method: 'post',
  path: '/auth/admin/password/forgot',
  id: 'post_auth_admin_password_forgot',
  tag: 'Authentication',
  summary: 'Ask for a staff password reset link',
  desc: 'Public. Always answers 200 with the same fixed message and the request id, whether or not a staff account uses that address, so it cannot be used to find out who has an account. Only an ACTIVE management account that has a password is sent a link; a waiting, deactivated or customer account is sent nothing. The link goes only to the registered address, works once and expires in 30 minutes (the owner-accepted customer value, setting PASSWORD_RESET_TTL_MINUTES); a new link ends the older one. The token is never returned. Limits: 10 per hour per IP address, 3 per hour per e-mail address, 60 s between two requests for the same address; every attempt counts whether or not the account exists. Super Admin and General Manager still need their authenticator at the next sign-in.',
  sec: 'pub',
  req: 'EmailAddressRequest',
  res: 'PublicAcknowledgement',
});
add({
  method: 'post',
  path: '/auth/admin/password/reset',
  id: 'post_auth_admin_password_reset',
  tag: 'Authentication',
  summary: 'Choose a new staff password with the e-mailed link',
  desc: 'Public. Sets a new password for the staff member the link was made for, ends every session and device of that account, clears any sign-in lock, and sends a "your password was changed" notice to the registered address. NO session is created: the person signs in next with POST /auth/admin/login. Every unusable link (unknown, used, expired, replaced, or the account is no longer active) answers the same 400 LINK_INVALID_OR_EXPIRED. A refused password (422 PASSWORD_REJECTED: 14 characters or more, not common, not built from the name, e-mail or mobile number) does NOT use the link up. Limit: 10 per hour per IP address.',
  sec: 'pub',
  req: 'AdminPasswordResetRequest',
  res: 'AdminPasswordResetResource',
});
for (const path of ['/auth/admin/password/forgot', '/auth/admin/password/reset']) {
  const o = d.paths[path].post;
  for (const c of ['401', '403', '404', '409']) delete o.responses[c]; // none of these can happen on these routes
  o.responses['413'] = { $ref: '#/components/responses/PayloadTooLarge' };
  o.responses['415'] = { $ref: '#/components/responses/UnsupportedMediaType' };
  o.responses['503'] = { $ref: '#/components/responses/ServiceUnavailable' };
  o.responses = Object.fromEntries(Object.entries(o.responses).sort((a, b) => a[0] - b[0]));
}
d.paths['/auth/admin/password/forgot'].post['x-rate-limit'] =
  '10 per hour per IP address; 3 per hour per email address; at least 60 s between two requests for the same email address. Every attempt is counted whether or not the account exists. Same numbers the owner accepted for customers (D-0082); they are settings.';
d.paths['/auth/admin/password/reset'].post['x-rate-limit'] = 'Per IP: 10 requests per hour; abuse detection on repeated invalid links.';
note(
  'N31 draft.42: staff password recovery by an e-mailed single-use link; new public operations post_auth_admin_password_forgot and post_auth_admin_password_reset (D-0189)',
);

// ---------------------------------------------------------------- draft.41: staff are invited by a one-time e-mailed link (D-0188)
// POST /admin/users was in the contract but had no way for the new person to set a first password, and its `status` allowed
// PENDING_ACTIVATION, a value the AccountStatus enum did not have. Staff are now invited: the account starts as PENDING_ACTIVATION with no
// password, a single-use link goes to the address typed (never shown to the creator), and a public operation lets the person set the password.
// A third operation sends a new link. The role matrix is fixed, so `permissions` and `assignedPinCodeIds` are refused on create, as on PATCH.
if (!S.AccountStatus.enum.includes('PENDING_ACTIVATION')) S.AccountStatus.enum.push('PENDING_ACTIVATION');
S.AccountStatus.description =
  'Account lifecycle. PENDING_ACTIVATION is a staff member who was invited and has not yet set a password (D-0188). Deletion is a separate controlled workflow (POST /admin/users/{id}/delete), not a status value.';
Object.assign(S.UserCreateRequest.properties, {
  fullName: { type: 'string', minLength: 2, maxLength: 120 },
  email: {
    type: 'string',
    format: 'email',
    description:
      "The activation link is sent to this address and nowhere else, so it must be the person's own. It cannot be changed afterwards; a wrong address is fixed by deactivating the account and creating it again with the right one (the wrong address stays used).",
  },
  role: {
    ...ref('ManagementRole'),
    description:
      'Super Admin may give GENERAL_MANAGER, ASSISTANT_MANAGER or MARKETING; a General Manager only ASSISTANT_MANAGER or MARKETING. Nobody creates a second SUPER_ADMIN (403 ROLE_NOT_PERMITTED).',
  },
  reportsToUserId: {
    type: 'string',
    description:
      'Optional. An ACTIVE staff member: a General Manager for an Assistant Manager; a General Manager or Assistant Manager for Marketing (422 MANAGER_NOT_FOUND or REPORTS_TO_ROLE_NOT_ALLOWED).',
  },
  assignedPinCodeIds: {
    type: 'array',
    items: { type: 'string' },
    uniqueItems: true,
    description:
      'Not accepted: a non-empty list answers 422 USE_PIN_ASSIGNMENT_OPERATIONS. Marketing PIN assignment has its own operations.',
  },
  status: {
    type: 'string',
    enum: ['PENDING_ACTIVATION'],
    description:
      'Optional. A new staff member always starts as PENDING_ACTIVATION, because the person sets their own password with the e-mailed link; ACTIVE is refused (422 NEW_STAFF_START_PENDING).',
  },
  permissions: {
    type: 'object',
    description: 'Not accepted: the role matrix is fixed and there are no custom permissions (422 ROLE_MATRIX_IS_FIXED).',
  },
});
S.UserResource.properties.activationExpiresAt = {
  type: 'string',
  format: 'date-time',
  description:
    'Present only while status is PENDING_ACTIVATION and a live activation link exists: when it stops working. Absent when the link expired or was replaced; send a new one.',
};
defs({
  ActivationClaimRequest: {
    type: 'object',
    required: ['email', 'activationToken', 'newPassword'],
    properties: {
      email: { type: 'string', format: 'email', description: 'The address the link was sent to.' },
      activationToken: {
        type: 'string',
        minLength: 32,
        maxLength: 512,
        writeOnly: true,
        description: 'The value after "#token=" in the e-mailed link. Single use, expires, never logged.',
      },
      newPassword: { type: 'string', minLength: 14, maxLength: 256, writeOnly: true },
    },
    additionalProperties: false,
    description:
      'The new staff member chooses their first password. Every management role needs at least 14 characters (the same rule as the first Super Admin).',
  },
  ActivationClaimResource: {
    type: 'object',
    required: ['activated', 'mfaSetupRequired'],
    properties: {
      activated: { type: 'boolean', description: 'Always true on success.' },
      mfaSetupRequired: {
        type: 'boolean',
        description:
          'True for Super Admin and General Manager (and anyone Super Admin required it for): after signing in they must set up an authenticator before doing anything else.',
      },
    },
    additionalProperties: false,
  },
});
envelope('ActivationClaimResource');
{
  const create = d.paths['/admin/users'].post;
  create.summary = 'Invite a staff member';
  create.description =
    "Creates a management user below the caller's own role and e-mails them a one-time activation link (owner direction 2026-12-17, D-0188; PRD 7.2). The account starts as PENDING_ACTIVATION with no password and cannot sign in. The link goes only to the e-mail address typed, works once and expires in 24 hours (my proposal); the creator is never shown it, so cannot activate the account in the person's place. Super Admin may create GENERAL_MANAGER, ASSISTANT_MANAGER and MARKETING; a General Manager only ASSISTANT_MANAGER and MARKETING (403 ROLE_NOT_PERMITTED otherwise, and always for SUPER_ADMIN). 409 USER_DETAILS_IN_USE when the e-mail address or mobile number already belongs to another account. 422 for a bad field (NAME_LENGTH, EMAIL_NOT_VALID, NOT_AN_INDIAN_MOBILE, ROLE_NOT_VALID, MANAGER_NOT_FOUND, REPORTS_TO_ROLE_NOT_ALLOWED, ROLE_MATRIX_IS_FIXED, USE_PIN_ASSIGNMENT_OPERATIONS, NEW_STAFF_START_PENDING). Requires Idempotency-Key and a recent critical re-authentication; the stored answer holds no secret.";
  create.parameters = create.parameters.filter((p) => p.$ref); // role, status and pinCodeId query parameters were copied from the list by mistake
}
add({
  method: 'post',
  path: '/admin/users/{id}/activation/resend',
  id: 'post_admin_users_id_activation_resend',
  tag: 'User administration',
  summary: 'Send a new activation link',
  desc: 'For a staff member who has not activated (status PENDING_ACTIVATION): the unused link stops working, a new one is e-mailed to the registered address and the answer carries its expiry in activationExpiresAt. 409 NOT_PENDING_ACTIVATION for anyone else. Super Admin, or a General Manager for roles below General Manager (403 otherwise). The link is never returned. Requires Idempotency-Key and a recent critical re-authentication. Deactivating a pending account ends its link; reactivating one that never activated returns it to PENDING_ACTIVATION with a new link.',
  sec: 'admin',
  res: 'UserResource',
  params: ['id'],
  roles: SAGM,
});
add({
  method: 'post',
  path: '/auth/admin/activation/claim',
  id: 'post_auth_admin_activation_claim',
  tag: 'Authentication',
  summary: 'Set the first password with an activation link',
  desc: 'Public. A staff member invited by POST /admin/users sets their password with the e-mailed single-use link. The e-mail address must be the one the link was sent to. On success the account becomes ACTIVE; NO session is created, so the person signs in next with POST /auth/admin/login, and Super Admin and General Manager are then taken straight to authenticator set-up (mfaSetupRequired tells the screen to say so). Every unusable link (unknown, used, expired, replaced, or the account is no longer waiting) answers the same 400 ACTIVATION_LINK_INVALID. A refused password (422 PASSWORD_REJECTED, 14 characters or more, not common, not built from the name, e-mail or mobile number) does NOT use the link up. Limit: 20 requests per hour per address (proposed).',
  sec: 'pub',
  req: 'ActivationClaimRequest',
  res: 'ActivationClaimResource',
});
{
  const claim = d.paths['/auth/admin/activation/claim'].post;
  for (const c of ['401', '403', '404', '409']) delete claim.responses[c]; // none of these can happen on this route
  claim.responses['503'] = { $ref: '#/components/responses/ServiceUnavailable' };
  claim.responses = Object.fromEntries(Object.entries(claim.responses).sort((a, b) => a[0] - b[0]));
  claim['x-rate-limit'] = 'Per IP: 20 requests per hour (proposed); abuse detection on repeated invalid links.';
}
note(
  'N30 draft.41: staff are invited by a one-time e-mailed link; AccountStatus gains PENDING_ACTIVATION; UserCreateRequest narrowed (status PENDING_ACTIVATION only, permissions and assignedPinCodeIds refused); UserResource gains activationExpiresAt; new operations post_admin_users_id_activation_resend and post_auth_admin_activation_claim (D-0188)',
);
// ---------------------------------------------------------------- draft.40: the import job carries the commit token (D-0186)
// Committing an import needs the validationToken of the validation that was checked, but no response carried one (the job resource allows
// no extra fields), so a client could never commit. The token is shown only while the job is VALIDATED. The job also names its type and file
// and says how many rows were posted, so the screen can list jobs. Only opening stock is built; other types answer 422 IMPORT_TYPE_NOT_AVAILABLE.
Object.assign(S.ImportJobResource.properties, {
  importType: { type: 'string', enum: ['CUSTOMERS', 'PRODUCTS', 'PRICES', 'OPENING_STOCK'], description: 'What the file holds.' },
  fileAssetId: { type: 'string', description: 'The uploaded file (purpose IMPORT_FILE) this job reads.' },
  validationToken: {
    type: 'string',
    description:
      'Present only while status is VALIDATED. Send it with the commit. A new validation makes a new token and the old one stops working.',
  },
  committedRows: { type: 'integer', description: 'Rows posted by the commit.' },
});
d.paths['/admin/imports'].post.description =
  'Creates an import job for an uploaded file. The file must be an AVAILABLE upload with purpose IMPORT_FILE made by the same person and not used by another job. Only OPENING_STOCK can be imported today; other types answer 422 IMPORT_TYPE_NOT_AVAILABLE. Nothing is read or written yet: validate next.';
d.paths['/admin/imports/{id}/validate'].post.description =
  'Reads the file and checks every row without writing anything (a dry run; dryRun false answers 422). mapping names the file column for each field (sku, variantCode, quantity). The job becomes VALIDATED with row counts, up to 100 row errors and a validationToken. Opening stock rows are refused when the product is unknown, a variant is missing or wrong, the quantity is not valid for the unit, the same item appears twice, or opening stock was already posted for it.';
d.paths['/admin/imports/{id}/commit'].post.description =
  'Posts the valid rows of a VALIDATED job after a recent second check. validationToken must be the one the job returned and confirmed must be true. 409 LOCATION_NOT_VALIDATED until the Super Admin has confirmed the farm location. Each row is posted once (a retry never posts it twice); rejected rows are not posted. The job becomes COMMITTED.';
note(
  'N29 draft.40: the import job carries importType, fileAssetId, committedRows and (while VALIDATED) the validationToken the commit needs; operations describe the decided behaviour (D-0186)',
);
// ---------------------------------------------------------------- draft.39: the price history says who changed what and when (D-0171)
// The history read returned only the rule as it stood after each change. The service keeps the change time, the action, the person and the
// reason for publishing, so the four are added as optional fields that appear on history entries only.
Object.assign(S.PriceRuleResource.properties, {
  changedAt: { type: 'string', format: 'date-time', description: 'Price history entries only: when this change was made.' },
  changeAction: {
    type: 'string',
    enum: ['CREATE', 'UPDATE', 'END_DATE_CHANGE', 'PUBLISH'],
    description: 'Price history entries only: what the change was. END_DATE_CHANGE is a published rule given a new end.',
  },
  changedByUserId: { type: 'string', description: 'Price history entries only: the staff user who made the change.' },
  changeReason: { type: 'string', description: 'Price history entries only: the reason written when the rule was published, if any.' },
});
d.paths['/admin/pricing/history'].get.description +=
  ' Newest change first. Each entry is the rule as it stood after the change, plus changedAt, changeAction, changedByUserId and (for a publish that had one) changeReason.';
note(
  'N28 draft.39: price history entries also carry changedAt, changeAction, changedByUserId and changeReason, so the screen can say who changed a price and when (D-0171)',
);
// ---------------------------------------------------------------- draft.38: the staff product read carries the unit id and GST rate (D-0165)
// Editing a product sends the whole product again, and the server replaces unitId and gstRateBps with what is sent. The read returned
// neither, so a screen could not send them back: saving any edit would have erased the GST rate (and so blocked every price publish).
S.ProductResource.properties.unitId = {
  type: 'string',
  description: 'The unit the product is sold in (unitCode is its code). Staff reads only.',
};
S.ProductResource.properties.gstRateBps = {
  type: 'integer',
  minimum: 0,
  maximum: 10000,
  description:
    'GST rate in basis points (500 = 5%), set by Super Admin or General Manager. Absent until set. Staff reads only; customers never receive it here.',
};
S.VariantResource.properties.isActive = {
  type: 'boolean',
  description: 'Whether the variant can be chosen. Staff reads only: customers are never shown an inactive variant.',
};
d.paths['/admin/catalogue/products/{id}'].get.description +=
  ' The answer carries unitId, gstRateBps and each variant isActive flag so an edit can send them back.';
S.UnitResource.properties.version = {
  type: 'integer',
  minimum: 1,
  description: 'The version of the unit. Editing a unit (PATCH) needs it as If-Match; no other read gave it.',
};
note(
  'N27 draft.38: the staff product read returns unitId, gstRateBps and each variant isActive flag, and the unit read returns its version, so editing a product cannot erase the GST rate and a unit can be edited (D-0165)',
);
// ---------------------------------------------------------------- draft.37: the version list carries the key version (D-0164)
d.paths['/admin/cms/{key}/versions'].get.responses['200'].headers = {
  ETag: {
    schema: { type: 'string' },
    description:
      'The version of the content key, quoted. It is what If-Match (publish) and expectedVersion (save draft, restore) carry. It is the only place to read it when the key has no draft.',
  },
};
d.paths['/admin/cms/{key}/versions'].get.description += ' The ETag header is the current version of the key, also when there is no draft.';
note(
  'N26 draft.37: the CMS version list answers with the key version in the ETag header, so a key without a draft can be edited again (D-0164)',
);
// ---------------------------------------------------------------- draft.36: order edits (D-0131)
d.paths['/orders/{id}'].patch.parameters = d.paths['/orders/{id}'].patch.parameters.filter((p) => p.name !== 'status');
d.paths['/orders/{id}'].patch.description =
  'The customer changes an order that is not yet paid (PENDING_APPROVAL, CONFIRMED or PAYMENT_PENDING): the full basket, address, customer type and coupon codes are sent and priced again like a quote. The order goes back to PENDING_APPROVAL for review, any open payment is cancelled and its coupon uses are given back and taken again. 409 ORDER_NOT_EDITABLE once paid or in any other state, 409 NOTHING_TO_CHANGE if nothing differs, 412 on a stale expectedVersion, 422 for an unusable line or coupon. Requires Idempotency-Key.';
d.paths['/admin/orders/{id}'].patch.description =
  'Super Admin or General Manager change the quantities of an approved order that is not yet paid. Lines are named by orderLineId (productId, or productId:variantId); the new price waits as a pending price for the customer to accept (price acceptance), which is the customer consent. A paid order, or one still awaiting approval, is refused with 409 ORDER_STATUS_NOT_ALLOWED. 409 NOTHING_TO_CHANGE, 412 stale expectedVersion. Requires Idempotency-Key.';
note('N23 draft.36: order edit operations describe the decided behaviour, lose a stray query parameter and gain Idempotency-Key (D-0131)');
// ---------------------------------------------------------------- draft.36: advertisements (D-0132)
for (const [path, m] of [
  ['/admin/ads', 'post'],
  ['/admin/ads/{id}', 'patch'],
])
  d.paths[path][m].parameters = (d.paths[path][m].parameters ?? []).filter((p) => p.name !== 'status');
d.components.schemas.AdvertisementResource.properties.description = { $ref: '#/components/schemas/BilingualText' };
d.components.schemas.AdvertisementResource.properties.status.description =
  'Stored states are DRAFT, PUBLISHED, PAUSED and ARCHIVED. SCHEDULED, ACTIVE and EXPIRED are worked out from startsAt and endsAt: a published banner is SCHEDULED before it starts, ACTIVE while it runs and EXPIRED after it ends.';
d.paths['/ads/active'].get.description =
  'The one banner shown to this customer, or 404 when there is none. Of the live banners that match the customer (customer type, PIN code of an active address, named customer; every target given must match) the most specific wins: a named customer, then a PIN code, then a customer type, then everyone; then the one that started last. targeting and version are not sent to the customer.';
d.paths['/admin/ads'].get.description =
  'Lists banners newest first. The status filter accepts DRAFT, SCHEDULED, ACTIVE, PAUSED, EXPIRED and ARCHIVED.';
d.paths['/admin/ads'].post.description =
  'Creates a draft. The image must be an AVAILABLE upload for purpose AD_BANNER; titles and button labels need English and Hindi. A draft is never shown. Super Admin and General Manager.';
d.paths['/admin/ads/{id}'].patch.description =
  'Replaces a draft (If-Match required). A published or paused banner accepts only a new endsAt (409 AD_FIELDS_LOCKED if anything else differs). 409 AD_NOT_EDITABLE once archived.';
d.paths['/admin/ads/{id}/publish'].post.description =
  'Publishes a draft or a paused banner (If-Match required). It runs between startsAt and endsAt, which are required; publishAt is refused (422, use startsAt). 409 AD_NOT_READY lists every reason: dates, image, destination or target missing.';
d.paths['/admin/ads/{id}/pause'].post.description =
  'Stops a scheduled or live banner (409 AD_NOT_RUNNING otherwise). It can be published again. Super Admin and General Manager.';
d.paths['/admin/ads/{id}/archive'].post.description =
  'The delete: the banner is kept but never shown or edited again (409 AD_ALREADY_ARCHIVED). Super Admin only (PRD 9.4).';
note(
  'N24 draft.36: advertisement resource gains description; stray query parameters removed; operations describe the decided behaviour (D-0132)',
);
// ---------------------------------------------------------------- draft.36: CMS content (D-0133)
S.CmsContent = {
  type: 'object',
  required: ['en', 'hi'],
  properties: { en: { type: 'string', minLength: 1, maxLength: 50000 }, hi: { type: 'string', maxLength: 50000 } },
  additionalProperties: false,
  description:
    'Plain text, never markup. English is required; Hindi may be empty while it is translated (the public read then returns the English text and the editor sees missingTranslation). Up to 50000 characters each (proposed limit).',
};
S.CmsResource.properties.content = ref('CmsContent');
S.CmsResource.properties.versionId = {
  type: 'string',
  description: 'Id of the published version row (use it to restore). Absent on a draft.',
};
S.CmsResource.properties.missingTranslation = { type: 'boolean', description: 'Sent to editors when the Hindi text is empty.' };
S.CmsResource.properties.version.description =
  'Admin answers: the version of the content key, which is what If-Match and expectedVersion carry. In the version list and the public read: the number of that published version.';
S.CmsResource.properties.publishedAt.description = 'The time that version goes or went live; in the future for a scheduled one.';
S.CmsDraftRequest.properties.content = ref('CmsContent');
d.paths['/admin/cms/{key}/versions'].get.responses['200'].content['application/json'].schema = ref('CmsResourcePageEnvelope');
d.paths['/cms/{key}'].get.description =
  'Public. The newest published version whose time has come, or 404. Hindi falls back to the English text when empty. Keys are lower-case letters, digits, hyphen and underscore, up to 64 characters.';
d.paths['/admin/cms/{key}/draft'].post.description =
  'Saves the working draft. A new key needs no expectedVersion; an existing key needs the current one (412 if stale, 422 if missing). At most 200 keys exist (409 CMS_KEY_LIMIT_REACHED). A draft is never public.';
d.paths['/admin/cms/{key}/publish'].post.description =
  'Publishes the draft as a new version (If-Match required): now, or at publishAt (in the next year). 409 CMS_NO_DRAFT without a draft. The draft is cleared. Super Admin and General Manager, including legal pages.';
d.paths['/admin/cms/{key}/versions'].get.description =
  'The draft first (first page only, status DRAFT; it is extra, the limit counts published versions) and then published versions, newest first. Assistant Manager may read.';
d.paths['/admin/cms/{key}/restore'].post.description =
  'Copies an old version into a new live version; history is never changed. 422 VERSION_NOT_FOUND for a version of another key, 409 NOTHING_TO_CHANGE if it is already live. Any draft is kept.';
note(
  'N25 draft.36: CMS content is plain bilingual text; the version list returns versions; resource gains versionId and missingTranslation (D-0133)',
);
// ---------------------------------------------------------------- draft.36: serving stored pictures (D-0134)
{
  const put = d.paths['/assets/{id}/content'].put;
  const image = { schema: { type: 'string', format: 'binary' } };
  d.paths['/assets/{id}/content'].get = {
    tags: put.tags,
    operationId: 'get_assets_id_content',
    summary: 'Read a stored picture',
    description:
      'Returns the picture itself (JPEG, PNG or WebP), served from the server own storage. Allowed: the person who uploaded it; management with catalogue read for product pictures and banners; a customer for a picture of a published product or for the banner currently shown to them. Anything else, including a file that is not a picture or not yet available, is 404. Sent with Cache-Control private, max-age=3600 and X-Content-Type-Options nosniff.',
    parameters: [put.parameters[0]],
    responses: {
      200: {
        description: 'The picture.',
        headers: {
          ETag: { description: 'The SHA-256 of the stored file, quoted.', schema: { type: 'string' } },
          'Cache-Control': { schema: { type: 'string' } },
        },
        content: { 'image/jpeg': image, 'image/png': image, 'image/webp': image },
      },
      400: { $ref: '#/components/responses/BadRequest' },
      401: { $ref: '#/components/responses/Unauthorized' },
      403: { $ref: '#/components/responses/Forbidden' },
      404: { $ref: '#/components/responses/NotFound' },
      429: { $ref: '#/components/responses/RateLimited' },
      500: { $ref: '#/components/responses/InternalError' },
      503: { $ref: '#/components/responses/ServiceUnavailable' },
    },
    security: put.security,
  };
  added.push('get_assets_id_content');
}
note('N26 draft.36: new operation get_assets_id_content serves stored pictures (owner ruling: server storage; D-0134)');
// ---------------------------------------------------------------- draft.36: staff reply to a ticket (D-0135)
{
  const op = structuredClone(d.paths['/tickets/{id}/messages'].post);
  for (const k of Object.keys(op)) if (k.startsWith('x-')) delete op[k];
  op.security = structuredClone(d.paths['/admin/tickets/{id}/reopen'].post.security);
  op.operationId = 'post_admin_tickets_id_messages';
  op.summary = 'Reply to a ticket';
  op.description =
    'Staff add a message to the thread (1 to 5000 characters; attachments not supported yet). Same level rule as resolve: Assistant Manager at level 1, General Manager up to level 2, Super Admin any. Marketing cannot reply. The ticket status does not change. 409 TICKET_RESOLVED once resolved (reopen it first), 409 TICKET_THREAD_FULL after 500 messages. On a customer ticket the customer sees the message as from staff; on an internal ticket it is an internal note.';
  d.paths['/admin/tickets/{id}/messages'] = { post: op };
  added.push('post_admin_tickets_id_messages');
}
note('N27 draft.36: new operation post_admin_tickets_id_messages lets staff reply in a ticket thread (D-0135)');
// ---------------------------------------------------------------- draft.36: dashboard, KPI list and sales reports (D-0137)
{
  const query = (name, schema, description) => ({ name, in: 'query', required: false, schema, ...(description ? { description } : {}) });
  S.KpiDefinitionResource = {
    type: 'object',
    required: ['id', 'label', 'format', 'permissionKey', 'roles'],
    properties: {
      id: { type: 'string' },
      label: ref('BilingualText'),
      format: { type: 'string', enum: ['NUMBER', 'CURRENCY', 'PERCENT', 'DURATION'] },
      permissionKey: { type: 'string' },
      description: { type: 'string' },
      roles: { type: 'array', items: ref('ManagementRole') },
    },
    additionalProperties: false,
    description:
      'One selectable KPI card. The list is fixed in the server (the settings operations that would let Super Admin edit it are not built yet).',
  };
  pageEnvelope('KpiDefinitionResource');
  S.KpiResource.properties.value.description =
    'CURRENCY values are whole paise; NUMBER values are counts; PERCENT values are whole percent.';
  S.DashboardResource.properties.dateRange = {
    type: 'object',
    required: ['range', 'from', 'to', 'timeZone'],
    properties: {
      range: { type: 'string', enum: ['TODAY', 'YESTERDAY', 'WEEK', 'MONTH', 'QUARTER', 'FINANCIAL_YEAR', 'CUSTOM'] },
      from: { type: 'string', format: 'date', description: 'First day included, in India time.' },
      to: { type: 'string', format: 'date', description: 'Last day included, in India time.' },
      timeZone: { type: 'string', const: 'Asia/Kolkata' },
    },
    additionalProperties: false,
  };
  const dash = d.paths['/admin/dashboard'].get;
  dash.parameters = [
    query('range', {
      type: 'string',
      enum: ['TODAY', 'YESTERDAY', 'WEEK', 'MONTH', 'QUARTER', 'FINANCIAL_YEAR', 'CUSTOM'],
      default: 'MONTH',
    }),
    query('from', { type: 'string', format: 'date' }, 'First day (YYYY-MM-DD, included). Only with range=CUSTOM.'),
    query(
      'to',
      { type: 'string', format: 'date' },
      'Last day (YYYY-MM-DD, included). Only with range=CUSTOM; at most 400 days after from.',
    ),
  ];
  dash.description =
    'The cards the caller chose (or every card the role may see, until they choose), with their values for the date range. Days are India time; the week starts on Monday; the quarter and year follow the April to March financial year. Order figures count orders by the day they were placed. Marketing sees only orders in its own scope. The ETag is the version of the saved choice (absent until a choice is saved).';
  const put = d.paths['/admin/dashboard/preferences'].put;
  put.description =
    "Saves the caller's chosen cards and their order, only from the cards their role may see (422 KPI_NOT_PERMITTED or KPI_UNKNOWN). The first save needs no If-Match; later saves need the current version (428 without, 412 if stale). Answers with the dashboard for the current month.";
  const cat = d.paths['/admin/reports/kpi-catalogue'].get;
  cat.parameters = [];
  cat.description = 'The KPI cards the caller may select. The list is fixed in the server and not paged.';
  cat.responses['200'].content['application/json'].schema = ref('KpiDefinitionResourcePageEnvelope');
  S.SalesReportResource.properties.basis = {
    type: 'string',
    const: 'ORDER_DATE',
    description: 'Orders are counted by the day they were placed (PRD 16.3). Cancelled and rejected orders are left out.',
  };
  S.SalesReportResource.properties.breakdown = {
    type: 'array',
    items: {
      type: 'object',
      required: ['dimension', 'key', 'orders', 'grossSalesPaise', 'discountPaise', 'netSalesPaise'],
      properties: {
        dimension: { type: 'string', enum: ['CUSTOMER_TYPE', 'PIN_CODE'] },
        key: { type: 'string' },
        orders: { type: 'integer' },
        grossSalesPaise: { type: 'integer' },
        discountPaise: { type: 'integer' },
        netSalesPaise: { type: 'integer' },
      },
      additionalProperties: false,
    },
  };
  S.SalesReportResource.required = [
    'period',
    'basis',
    'totalOrders',
    'grossSalesPaise',
    'discountPaise',
    'refundPaise',
    'netSalesPaise',
    'currency',
  ];
  S.SalesReportResource.properties.grossSalesPaise.description = 'Sum of order subtotals before discounts.';
  S.SalesReportResource.properties.refundPaise.description = 'Always 0 until refunds are built.';
  S.SalesReportResource.properties.netSalesPaise.description = 'Sum of order totals after discounts (GST included).';
  const stripPaging = (op) => (op.parameters = op.parameters.filter((x) => !['limit', 'cursor'].includes(x.name)));
  const monthly = d.paths['/admin/reports/sales/monthly'].get;
  stripPaging(monthly);
  monthly.parameters.find((x) => x.name === 'year').schema = { type: 'integer', minimum: 2000, maximum: 2100 };
  monthly.parameters.find((x) => x.name === 'month').schema = { type: 'integer', minimum: 1, maximum: 12 };
  monthly.parameters.find((x) => x.name === 'customerType').schema = ref('CustomerType');
  monthly.description =
    'Sales for one calendar month (India time): orders placed in it, cancelled and rejected orders left out. Totals plus a breakdown by customer type and by PIN code (the 200 largest). Invoiced and collected values are not included yet (invoices and payments are not part of the report). Viewing is audited.';
  const yearly = d.paths['/admin/reports/sales/yearly'].get;
  stripPaging(yearly);
  yearly.parameters.find((x) => x.name === 'financialYear').schema = { type: 'string', pattern: '^\\d{4}-\\d{2}$', example: '2026-27' };
  yearly.parameters.find((x) => x.name === 'customerType').schema = ref('CustomerType');
  yearly.description =
    'Sales for one financial year (1 April to 31 March, India time, for example 2026-27). Same figures and breakdown as the monthly report. Viewing is audited.';
}
note(
  'N28 draft.36: dashboard gains date-range parameters and a typed date range; KPI list returns KPI definitions; sales reports lose paging and gain basis, typed breakdown and parameter limits (D-0137)',
);
// ---------------------------------------------------------------- draft.36: dashboard trend and action queue (D-0146)
{
  const dash = d.paths['/admin/dashboard'].get;
  const mk = (summary, description, operationId, schemaName, params) => ({
    get: {
      tags: dash.tags,
      operationId,
      summary,
      description,
      parameters: params,
      responses: {
        200: {
          description: summary,
          content: { 'application/json': { schema: ref(schemaName + 'Envelope') } },
        },
        ...Object.fromEntries(Object.entries(dash.responses).filter(([c]) => c !== '200' && c !== '304')),
      },
      security: dash.security,
    },
  });
  S.DashboardTrendResource = {
    type: 'object',
    required: ['dateRange', 'basis', 'currency', 'points'],
    properties: {
      dateRange: S.DashboardResource.properties.dateRange,
      basis: { type: 'string', const: 'ORDER_DATE' },
      currency: { type: 'string', const: 'INR' },
      points: {
        type: 'array',
        description: 'One point for every day in the range, oldest first; days with no orders carry zeros.',
        items: {
          type: 'object',
          required: ['date', 'orders', 'netSalesPaise'],
          properties: {
            date: { type: 'string', format: 'date' },
            orders: { type: 'integer', minimum: 0 },
            netSalesPaise: { type: 'integer', minimum: 0 },
          },
          additionalProperties: false,
        },
      },
    },
    additionalProperties: false,
  };
  S.ActionQueueResource = {
    type: 'object',
    required: ['items', 'generatedAt'],
    properties: {
      items: {
        type: 'array',
        items: {
          type: 'object',
          required: ['id', 'count'],
          properties: {
            id: { type: 'string', enum: ['ORDERS_AWAITING_APPROVAL', 'CUSTOMERS_AWAITING_APPROVAL', 'OPEN_TICKETS'] },
            count: { type: 'integer', minimum: 0 },
          },
          additionalProperties: false,
        },
      },
      generatedAt: { type: 'string', format: 'date-time' },
    },
    additionalProperties: false,
  };
  envelope('DashboardTrendResource');
  envelope('ActionQueueResource');
  d.paths['/admin/dashboard/trend'] = mk(
    'Daily orders and sales for the dashboard chart',
    'One point per day (India time) for the same date range choices as the dashboard. Orders are counted by the day they were placed; cancelled and rejected orders are left out, as in the sales reports. Values are orders and net sales in whole paise (GST included). Marketing sees only orders in its own scope.',
    'get_admin_dashboard_trend',
    'DashboardTrendResource',
    structuredClone(dash.parameters),
  );
  d.paths['/admin/dashboard/action-queue'] = mk(
    'Work waiting for a decision',
    'Counts of work waiting right now, whatever the date: orders waiting for approval (Marketing: its own scope only), customers waiting for approval and open tickets (not shown to Marketing). Payments needing review and low-stock items are not included yet: payment review is not built and no low-stock threshold is configured.',
    'get_admin_dashboard_action_queue',
    'ActionQueueResource',
    [],
  );
  added.push('get_admin_dashboard_trend', 'get_admin_dashboard_action_queue');
}
note(
  'N29 draft.36: new operations get_admin_dashboard_trend and get_admin_dashboard_action_queue for the dashboard chart and action queue (D-0146)',
);
// ---------------------------------------------------------------- draft.36: settings (low-stock threshold), queue items, customer name (D-0149)
{
  const items = S.ActionQueueResource.properties.items.items.properties.id;
  items.enum = ['ORDERS_AWAITING_APPROVAL', 'CUSTOMERS_AWAITING_APPROVAL', 'OPEN_TICKETS', 'PAYMENTS_NEEDING_REVIEW', 'LOW_STOCK_ITEMS'];
  d.paths['/admin/dashboard/action-queue'].get.description =
    'Counts of work waiting right now, whatever the date: orders waiting for approval (Marketing: its own scope only); for staff other than Marketing also customers waiting for approval, open tickets and payments needing review (money received for an order that can no longer be paid, so a refund is due, or a disputed payment). Super Admin and General Manager also get low-stock items once a low-stock threshold is saved: stock lines at or below it.';
  S.OrderResource.properties.customerName = {
    type: 'string',
    description: "The customer's full name. Sent only to staff (the staff order list and detail).",
  };
  S.OrderResource.properties.customerBusinessName = {
    type: 'string',
    description: "The customer's business name. Sent only to staff (the staff order list and detail).",
  };
  S.SettingsPatchRequest.required = ['value'];
  S.SettingsPatchRequest.properties.expectedVersion.description =
    'Optional. When sent it must equal the If-Match version. The If-Match header is the control.';
  S.SettingsPatchRequest.properties.value['x-open-item'] =
    'Typed per key. Built: LOW_STOCK_THRESHOLD takes exactly { quantity } as a whole number from 0 to 1,000,000 (422 FIELDS_NOT_ALLOWED or QUANTITY_NOT_VALID).';
  const strip = (op, names) => (op.parameters = op.parameters.filter((x) => !names.includes(x.name)));
  const list = d.paths['/admin/settings'].get;
  strip(list, ['category', 'limit', 'cursor']);
  list.description =
    'The saved settings the caller may see (not paged). Built key: LOW_STOCK_THRESHOLD, visible to Super Admin and General Manager. A key that was never saved is not listed.';
  const get = d.paths['/admin/settings/{key}'].get;
  strip(get, ['category', 'limit', 'cursor']);
  get.description =
    'One saved setting with its version in the ETag. 404 for a key that does not exist, was never saved, or is not for the caller. Built key: LOW_STOCK_THRESHOLD (Super Admin and General Manager).';
  const patch = d.paths['/admin/settings/{key}'].patch;
  patch.parameters = patch.parameters.filter((x) => x.name !== 'category' && x.$ref !== '#/components/parameters/IfMatch');
  patch.description =
    'Saves a setting. The first save of a key needs no If-Match; later saves need the current version (428 without, 412 if stale). LOW_STOCK_THRESHOLD: one number for all stock, in whole units of each product (Super Admin and General Manager; PRD 6.6). Any other key is 404. The change is audited with the old and new value.';
}
note(
  'N30 draft.36: settings built for LOW_STOCK_THRESHOLD; action queue gains payments needing review and low-stock items; staff order views carry customer name (D-0149)',
);
// ---------------------------------------------------------------- draft.36: Excel exports of the sales reports (D-0139)
{
  const drop = (op, names) => (op.parameters = op.parameters.filter((x) => !names.includes(x.name)));
  const post = d.paths['/admin/exports'].post;
  drop(post, ['status']);
  post.description =
    'Super Admin only; needs a recent second check. Queues an Excel export and answers 202 with the job. Built types: SALES_MONTHLY (filters year and month, optional pinCodeId and customerType) and SALES_YEARLY (financialYear, optional pinCodeId and customerType); any other type is 422 EXPORT_TYPE_NOT_AVAILABLE. Every file carries a confidential banner, a printed header and footer, and the name of the person who asked. At most 5 unfinished exports per person (409 EXPORT_LIMIT_REACHED). Requires Idempotency-Key.';
  const get = d.paths['/admin/exports/{id}'].get;
  drop(get, ['status', 'limit', 'cursor']);
  get.description =
    'The job and its status: QUEUED, PROCESSING, READY (with downloadUrl and expiresAt), FAILED or EXPIRED. The file is kept for 15 minutes after it is ready. Only the person who asked can read a job; anyone else gets 404.';
  S.ExportJobResource.properties.downloadUrl.description =
    'Sent only while READY. Needs the same sign-in as the API and a recent second check.';
  d.paths['/admin/exports/{id}/download'] = {
    get: {
      tags: get.tags,
      operationId: 'get_admin_exports_id_download',
      summary: 'Download an export file',
      description:
        'The Excel file of a READY export, only for the person who asked. 404 when the job is not theirs or not ready; 410 EXPORT_EXPIRED after the 15 minutes. Sent with Cache-Control no-store and as an attachment. Downloads are audited.',
      parameters: [get.parameters[0]],
      responses: {
        200: {
          description: 'The Excel file.',
          content: {
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': { schema: { type: 'string', format: 'binary' } },
          },
        },
        400: { $ref: '#/components/responses/BadRequest' },
        401: { $ref: '#/components/responses/Unauthorized' },
        403: { $ref: '#/components/responses/Forbidden' },
        404: { $ref: '#/components/responses/NotFound' },
        410: { $ref: '#/components/responses/Gone' },
        429: { $ref: '#/components/responses/RateLimited' },
        500: { $ref: '#/components/responses/InternalError' },
        503: { $ref: '#/components/responses/ServiceUnavailable' },
      },
      security: structuredClone(get.security),
    },
  };
  added.push('get_admin_exports_id_download');
}
note('N29 draft.36: exports gain a download operation; stray query parameters removed; built types and limits described (D-0139)');
// ---------------------------------------------------------------- per-operation metadata for ALL operations
const METHODS = ['get', 'put', 'post', 'delete', 'patch'];
const IDEM =
  /^(post|patch)_(admin_onboarding_(drafts_id_handoff|drafts_id_submit|id_approve|id_reject|id_override_approve)|handoff_submit|orders$|orders_id_(cancel|collected|price_acceptance|payments_razorpay)|admin_orders_id_\w+|admin_payments_id_reconcile|admin_inventory_(opening_balance|receipts|adjustments|adjustments_id_approve|stock_counts|stock_counts_id_(submit|reconcile)|exceptions_id_resolve)|admin_cash_collections|cash_collections_id_customer_confirmation|admin_refunds|admin_ledger_adjustments|admin_ledgers_id_opening_balance|admin_coupons_id_(assign|assignments_assignmentId_revoke)|admin_users_id_mfa_reset|admin_users_id_mfa_requirement|admin_users$|admin_users_id_activation_resend|admin_exports|admin_audit_events_export|admin_imports$|admin_imports_id_commit|admin_imports_id_rollback|customers_me_privacy_requests|admin_privacy_requests_id_process|admin_grievances_id_resolve|customers_me_grievances|tickets$|admin_tickets$|orders_id$|admin_orders_id$)/;
const SELF_APPROVE_FALSE = /(approve|override_approve|reconcile|process)/;
let nIdem = 0,
  nAudit = 0;
// ---------------------------------------------------------------- draft.99: collection date on an order (PRD 3.2; D-0323)
S.OrderResource.properties.collectionDate = {
  type: 'string',
  format: 'date',
  description: 'The day the farm expects the order to be collected (India). Set by staff; absent until then.',
};
defs({
  OrderCollectionDateRequest: {
    type: 'object',
    required: ['expectedVersion', 'date'],
    properties: {
      expectedVersion: { type: 'integer', minimum: 1 },
      date: { type: ['string', 'null'], format: 'date', description: 'YYYY-MM-DD, today or later and not a closed day; null removes it.' },
    },
    additionalProperties: false,
  },
});
add({
  method: 'put',
  path: '/admin/orders/{id}/collection-date',
  id: 'put_admin_orders_id_collection_date',
  tag: 'Administration',
  summary: 'Set or remove the collection date of an order',
  desc: 'Records the day an approved, not yet collected order is to be collected. A date in the past, more than 365 days ahead or on a closed day is refused (422). 409 ORDER_NOT_SCHEDULABLE in any other status. The customer is told in the app. A change of the order by the customer removes the date.',
  sec: 'admin',
  req: 'OrderCollectionDateRequest',
  res: 'OrderResource',
  params: ['id'],
  q: [{ $ref: '#/components/parameters/IdempotencyKey' }],
  roles: SAGM,
});
note('N90 draft.99: PUT /admin/orders/{id}/collection-date and Order.collectionDate (D-0323)');
// ---------------------------------------------------------------- draft.100: undoing an import batch (PRD 19.1; D-0325)
S.ImportJobResource.properties.status.enum = ['UPLOADED', 'VALIDATING', 'VALIDATED', 'COMMITTED', 'ROLLED_BACK', 'FAILED'];
Object.assign(S.ImportJobResource.properties, {
  canRollBack: { type: 'boolean', description: 'True while the job has records that can still be undone.' },
  rolledBackAt: { type: 'string', format: 'date-time' },
  rolledBackRows: { type: 'integer', description: 'Rows whose records have been undone.' },
  keptRows: { type: 'integer', description: 'Rows kept because their records have been used or changed. See errors.' },
});
defs({
  ImportRollbackRequest: {
    type: 'object',
    required: ['confirmed', 'reason'],
    properties: { confirmed: { type: 'boolean' }, reason: { type: 'string', minLength: 3, maxLength: 500 } },
    additionalProperties: false,
  },
});
add({
  method: 'post',
  path: '/admin/imports/{id}/rollback',
  id: 'post_admin_imports_id_rollback',
  tag: 'Data import',
  summary: 'Undo what a committed import made',
  desc: 'PRODUCTS, PRICES and CUSTOMERS only, after a recent second check. A product is removed only while unchanged and unused, a customer draft only while the customer has not finished it, and an imported price is cancelled or ended. Rows that are kept appear in errors with field rollback. It can be run again. The job becomes ROLLED_BACK once anything was undone. 409 ROLLBACK_NOT_AVAILABLE for stock and statement imports, which are corrected with new entries.',
  sec: 'admin',
  req: 'ImportRollbackRequest',
  res: 'ImportJobResource',
  params: ['id'],
  q: [{ $ref: '#/components/parameters/IdempotencyKey' }],
  roles: SA,
});
note('N91 draft.100: POST /admin/imports/{id}/rollback and the ROLLED_BACK import status (D-0325)');
// ---------------------------------------------------------------- draft.101: advance orders (PRD 3.2, 12.5, 25; D-0326)
{
  const wanted = {
    type: ['string', 'null'],
    format: 'date',
    description: 'The day the customer asks to collect (India). Only while advance orders are switched on. Staff set the collection date.',
  };
  S.PlaceOrderRequest.properties.requestedDate = wanted;
  S.OrderEditRequest.properties.requestedDate = { ...wanted, description: `${wanted.description} Left out keeps it; null removes it.` };
  S.OrderResource.properties.requestedDate = { type: 'string', format: 'date', description: 'The day the customer asked to collect.' };
  S.AppContactResource.properties.pickup.properties.advance = {
    type: 'object',
    required: ['maxDaysAhead'],
    properties: {
      maxDaysAhead: { type: 'integer', minimum: 1, maximum: 60 },
      note: {
        type: 'object',
        required: ['en'],
        properties: { en: { type: 'string' }, hi: { type: 'string' } },
        additionalProperties: false,
      },
    },
    additionalProperties: false,
    description: 'Present only while customers may ask for a date in advance.',
  };
  d.paths['/admin/settings/{key}'].patch.description +=
    ' ADVANCE_ORDERS: { enabled, maxDaysAhead: 1 to 60, note: { en, hi } } (Super Admin only; PRD 3.2). Off until saved.';
}
note('N92 draft.101: advance orders: the setting, requestedDate on orders and pickup.advance on GET /contact (D-0326)');
// ---------------------------------------------------------------- draft.102: working stages on open tickets (PRD 18.3; D-0328)
d.paths['/admin/settings/{key}'].patch.description +=
  ' TICKET_STAGES: { stages: [{ en, hi?, customerSees }] }, up to 12, no repeats (Super Admin only; PRD 18.3).';
const stageName = { type: 'string', minLength: 1, maxLength: 60 };
S.TicketResource.properties.stage = {
  type: 'object',
  required: ['en'],
  properties: { en: stageName, hi: stageName, customerSees: { type: 'boolean', description: 'Staff only.' } },
  additionalProperties: false,
  description: 'The working stage of an open ticket. A customer receives only a stage marked for them.',
};
S.TicketThreadResource.properties.stageChoices = {
  type: 'array',
  description: 'Staff only. The stages that can be given to this ticket; empty once it is resolved.',
  items: {
    type: 'object',
    required: ['en', 'customerSees'],
    properties: { en: stageName, hi: stageName, customerSees: { type: 'boolean' } },
    additionalProperties: false,
  },
};
defs({
  TicketStageRequest: {
    type: 'object',
    required: ['stage'],
    properties: { stage: { type: ['string', 'null'], maxLength: 60, description: 'The English name of a saved stage, or null.' } },
    additionalProperties: false,
  },
});
add({
  method: 'put',
  path: '/admin/tickets/{id}/stage',
  id: 'put_admin_tickets_id_stage',
  tag: 'Support administration',
  summary: 'Set or clear the working stage of an open ticket',
  desc: 'Gives an open ticket one of the saved stages, or none. The status, level and time limits do not change. A role can act only on tickets at or below its own level. 409 TICKET_RESOLVED; 422 STAGE_NOT_FOUND. Resolving a ticket removes its stage.',
  sec: 'admin',
  req: 'TicketStageRequest',
  res: 'TicketResource',
  params: ['id'],
  roles: ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER'],
});
note('N93 draft.102: PUT /admin/tickets/{id}/stage, the TICKET_STAGES setting and Ticket.stage (D-0328)');
for (const [path, item] of Object.entries(d.paths))
  for (const m of METHODS) {
    const op = item[m];
    if (!op) continue;
    const segs = path.split('/').filter(Boolean);
    const staticSegs = segs.filter((s) => !s.startsWith('{'));
    const lastStatic = staticSegs[staticSegs.length - 1];
    const endsWithVar = segs[segs.length - 1].startsWith('{');
    const isAdmin = segs[0] === 'admin';
    const isActionPath =
      !endsWithVar && m === 'post' && staticSegs.length > 1 && segs.length > 1 && (segs[segs.length - 2] || '').startsWith('{');
    const resource = (isActionPath ? staticSegs[staticSegs.length - 2] : lastStatic) || 'root';
    const verb = isActionPath
      ? lastStatic
      : m === 'get'
        ? endsWithVar
          ? 'read'
          : 'list'
        : m === 'post'
          ? 'create'
          : m === 'delete'
            ? 'delete'
            : 'update';
    const ns = isAdmin ? '' : segs[0] === 'webhooks' ? 'webhook:' : op.security && op.security.length === 0 ? 'public:' : 'self:';
    let action = `${ns}${resource.replace(/-/g, '_')}:${verb.replace(/-/g, '_')}`;
    if (/^post_admin_exports$/.test(op.operationId)) action = 'reports:financial-export';
    if (/^(post|patch)_admin_pricing_rules/.test(op.operationId))
      action = 'pricing:base-price:' + (op.operationId.endsWith('publish') ? 'publish' : m === 'post' ? 'create' : 'update');
    if (/^post_admin_cash_collections$/.test(op.operationId)) action = 'cash-collections:create';
    if (/^post_admin_users_id_mfa_reset$/.test(op.operationId)) action = 'users:mfa_reset';
    if (/^post_admin_users_id_mfa_requirement$/.test(op.operationId)) action = 'users:mfa_requirement';
    if (/^post_admin_users_id_activation_resend$/.test(op.operationId)) action = 'users:activation_resend';
    if (/^post_auth_admin_activation_claim$/.test(op.operationId)) action = 'public:activation:claim';
    if (/^post_auth_admin_password_forgot$/.test(op.operationId)) action = 'public:admin_password:forgot';
    if (/^post_auth_admin_password_reset$/.test(op.operationId)) action = 'public:admin_password:reset';
    if (/^post_admin_cash_collections_id_approve$/.test(op.operationId)) action = 'cash-collections:approve';
    if (/^post_admin_onboarding_id_(approve|reject|override_approve)$/.test(op.operationId))
      action = 'onboarding:review:' + verb.replace(/-/g, '_');
    op['x-permission-action'] = action;
    if (!op['x-record-scope']) {
      const effSec = op.security ?? d.security ?? [];
      if (effSec.length === 0) op['x-record-scope'] = 'public';
      else if (segs[0] === 'auth') op['x-record-scope'] = 'own-account';
      else if (!isAdmin && effSec[0]?.bearerAuth && segs[0] === 'catalogue')
        op['x-record-scope'] = 'catalogue-filtered-by-customer-type-and-pin';
      else if (!isAdmin && effSec[0]?.bearerAuth) op['x-record-scope'] = 'customer-owned';
      else if (isAdmin && (op['x-required-roles'] || []).includes('MARKETING') && (op['x-required-roles'] || []).length === 1)
        op['x-record-scope'] = 'marketing-owned-and-assigned-pin';
      else if (isAdmin && op['x-required-roles']?.length === 1 && op['x-required-roles'][0] === 'SUPER_ADMIN')
        op['x-record-scope'] = 'global';
      else if (isAdmin) op['x-record-scope'] = 'role-policy';
    }
    if ((m === 'post' || m === 'patch') && IDEM.test(op.operationId)) {
      op['x-idempotency-required'] = true;
      nIdem++;
      op.parameters ||= [];
      if (!op.parameters.some((p) => p.$ref?.endsWith('IdempotencyKey')))
        op.parameters.push({ $ref: '#/components/parameters/IdempotencyKey' });
    }
    if (m !== 'get' && isAdmin) {
      op['x-audit-event'] = { name: action.replace(/:/g, '.'), fields: ['actor', 'target', 'before', 'after', 'reason', 'requestId'] };
      if (op.operationId === 'post_admin_users_id_mfa_reset') op['x-audit-event'].name = 'auth.admin.mfa.reset'; // the name the server writes
      if (op.operationId === 'post_admin_users_id_mfa_requirement') op['x-audit-event'].name = 'auth.admin.mfa.requirement.changed';
      if (op.operationId === 'post_admin_users') op['x-audit-event'].name = 'user.create'; // the names the server writes (D-0188)
      if (op.operationId === 'post_admin_users_id_activation_resend') op['x-audit-event'].name = 'user.activation.resend';
      if (op.operationId === 'post_admin_users_id_email') op['x-audit-event'].name = 'user.email.change';
      nAudit++;
    }
    if (isAdmin && m === 'post' && SELF_APPROVE_FALSE.test(op.operationId)) op['x-self-approval-policy'] = false;
  }
note(`M01 x-permission-action on all operations; x-idempotency-required on ${nIdem}; x-audit-event on ${nAudit}`);
// Authorisation map (packages/shared/src/authz): x-authz-*, derived x-required-roles, x-record-scope, self-approval flags.
// D-0262: support ticket analytics (PRD 16.2, 18.2).
{
  const op = structuredClone(d.paths['/admin/reports/sales/monthly'].get);
  op.operationId = 'get_admin_reports_tickets';
  op.summary = 'Support ticket report';
  op.description =
    'Ticket counts and times for a period of India calendar days (both ends included, at most 400 days; with neither date, the last 30 days). Opened and resolved count the period; open, escalated, reopened, ageing and awaiting first response are as of now. First response time is the average hours from a customer opening a ticket to the first staff message, for customer tickets opened in the period; null when none. Resolution time is the average hours for tickets resolved in the period; null when none. No response targets (SLA) are reported. Viewing is audited.';
  op['x-permission-action'] = 'tickets:report';
  op.parameters = ['from', 'to'].map((name) => ({ name, in: 'query', required: false, schema: { type: 'string', format: 'date' } }));
  const count = { type: 'integer', minimum: 0 };
  const hours = { type: ['number', 'null'], minimum: 0 };
  S.TicketReportResource = {
    type: 'object',
    additionalProperties: false,
    properties: {
      from: { type: 'string', format: 'date' },
      to: { type: 'string', format: 'date' },
      generatedAt: { type: 'string', format: 'date-time' },
      opened: count,
      resolved: count,
      openNow: count,
      escalatedNow: count,
      reopenedNow: count,
      awaitingFirstResponse: count,
      averageFirstResponseHours: hours,
      averageResolutionHours: hours,
      truncated: { type: 'boolean', description: 'True when more than 20,000 tickets matched and only the newest were counted.' },
      ageing: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['band', 'count'],
          properties: { band: { type: 'string', enum: ['UNDER_1_DAY', '1_TO_3_DAYS', '4_TO_7_DAYS', 'OVER_7_DAYS'] }, count },
        },
      },
      breakdown: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['dimension', 'id', 'key', 'opened', 'openNow', 'resolved'],
          properties: {
            dimension: { type: 'string', enum: ['CATEGORY', 'PRIORITY', 'MANAGER', 'DISTRICT', 'PIN_CODE', 'CUSTOMER'] },
            id: { type: 'string' },
            key: { type: 'string', description: 'The name shown; empty when there is none (for example not assigned).' },
            opened: count,
            openNow: count,
            resolved: count,
          },
        },
      },
    },
  };
  S.TicketReportResource.required = Object.keys(S.TicketReportResource.properties);
  S.TicketReportResourceEnvelope = {
    type: 'object',
    additionalProperties: false,
    required: ['data', 'requestId'],
    properties: { data: { $ref: '#/components/schemas/TicketReportResource' }, requestId: { type: 'string' } },
  };
  op.responses['200'].content['application/json'].schema = { $ref: '#/components/schemas/TicketReportResourceEnvelope' };
  d.paths['/admin/reports/tickets'] = { get: op };
  added.push('get_admin_reports_tickets');
}
note('N57 draft.68: new operation get_admin_reports_tickets, support ticket analytics (D-0262)');
// Deleting a staff account (PRD 7.6, D-0265). Deletion is not a status (see AccountStatus), and the account's name and e-mail are
// erased, so the answer cannot be a UserResource: it says which account was deleted and when.
{
  S.DeletedUserResource = {
    type: 'object',
    additionalProperties: false,
    required: ['id', 'deletedAt'],
    properties: { id: { type: 'string' }, deletedAt: { type: 'string', format: 'date-time' } },
  };
  const op = d.paths['/admin/users/{id}/delete'].post;
  envelope('DeletedUserResource');
  op.responses['200'].content['application/json'].schema = ref('DeletedUserResourceEnvelope');
  op.description =
    'Permanently deletes a management (staff) account that was deactivated first: the name, e-mail address, mobile number, password and ' +
    'two-step verification are erased and the account can never be used or read again. Audit events and business records stay. ' +
    'Super Admin only; the one Super Admin and your own account are refused.';
}
note('N58 draft.69: staff account deletion answers the id and time of deletion (D-0265)');
// Deleting a customer account (PRD 7.6, D-0266).
{
  const op = structuredClone(d.paths['/admin/users/{id}/delete'].post);
  op.operationId = 'post_admin_customers_id_delete';
  op.summary = 'Delete a customer account permanently';
  op.description =
    'Permanently deletes a customer account that is DEACTIVATED or REJECTED and has no order, ticket, grievance, payment or coupon use ' +
    '(409 CUSTOMER_HAS_RECORDS) and no privacy request under legal hold (409 LEGAL_HOLD). Name, e-mail, mobile, password, profile, ' +
    'addresses, cart, favourites, devices, notices and files are erased. Consent records, privacy requests (without their text) and ' +
    'the audit log stay. Super Admin only.';
  op.tags = d.paths['/admin/customers/{id}/deactivate'].post.tags;
  op['x-permission-action'] = 'customers:delete';
  d.paths['/admin/customers/{id}/delete'] = { post: op };
  added.push('post_admin_customers_id_delete');
}
note('N59 draft.70: new operation post_admin_customers_id_delete, permanent deletion of a customer account (D-0266)');
// Ticket response and resolution targets (PRD 18.3, D-0267).
for (const [name, type, text] of [
  ['responseDueAt', 'string', 'Staff only. When the first staff reply is due; present while a customer ticket still waits for one.'],
  ['responseOverdue', 'boolean', 'Staff only. True when responseDueAt has passed.'],
  ['resolutionDueAt', 'string', 'Staff only. When the ticket should be resolved; present while it is open and was not reopened.'],
  ['resolutionOverdue', 'boolean', 'Staff only. True when resolutionDueAt has passed.'],
])
  S.TicketResource.properties[name] = { type, ...(type === 'string' ? { format: 'date-time' } : {}), description: text };
d.paths['/admin/settings/{key}'].patch.description +=
  ' TICKET_TARGETS: { targets: { LOW, NORMAL, HIGH, URGENT: { respondHours, resolveHours } } }, whole hours 1 to 720 or null (Super Admin only; PRD 18.3).';
note('N60 draft.71: ticket response and resolution targets; due and overdue fields on staff tickets (D-0267)');
// Restrictions on one staff member (PRD 6.3, 6.6; D-0268). Restrict only: nothing here gives more than the role does.
{
  const restriction = {
    type: 'object',
    additionalProperties: false,
    required: ['area', 'access'],
    properties: { area: { type: 'string', maxLength: 40 }, access: { type: 'string', enum: ['VIEW_ONLY', 'NONE'] } },
  };
  S.PermissionRestriction = restriction;
  S.UserPermissions = {
    type: 'object',
    additionalProperties: false,
    required: ['userId', 'role', 'version', 'restrictions', 'areas'],
    properties: {
      userId: { type: 'string' },
      role: ref('ManagementRole'),
      version: { type: 'integer', minimum: 0, description: 'Send back as expectedVersion. 0 until something was saved.' },
      restrictions: {
        type: 'array',
        items: {
          ...restriction,
          required: ['area', 'access', 'setByRole'],
          properties: { ...restriction.properties, setByRole: { type: 'string', enum: ['SUPER_ADMIN', 'GENERAL_MANAGER'] } },
        },
      },
      areas: {
        type: 'array',
        description: 'The areas this role has, and so can be restricted in.',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['area', 'changes', 'locked'],
          properties: {
            area: { type: 'string' },
            changes: { type: 'boolean', description: 'The role can do more than view, so VIEW_ONLY means something.' },
            locked: { type: 'boolean', description: 'The person asking may not change this area.' },
          },
        },
      },
    },
  };
  S.UserPermissionsRequest = {
    type: 'object',
    additionalProperties: false,
    required: ['restrictions', 'reason', 'expectedVersion'],
    properties: {
      restrictions: { type: 'array', maxItems: 60, items: ref('PermissionRestriction'), description: 'The whole list for this role.' },
      reason: { type: 'string', minLength: 5, maxLength: 500 },
      expectedVersion: { type: 'integer', minimum: 0 },
    },
  };
  S.UserResource.properties.restrictions = {
    type: 'array',
    items: ref('PermissionRestriction'),
    description: 'GET /me only: restrictions placed on the signed-in staff member. Absent when there are none.',
  };
  envelope('UserPermissions');
  const read = structuredClone(d.paths['/admin/users/{id}'].get);
  read.operationId = 'get_admin_users_id_permissions';
  read.summary = 'Restrictions on a staff member';
  read.description =
    'The areas this staff member can be restricted in and what is restricted now (Super Admin; General Manager for users below).';
  read.responses['200'].content['application/json'].schema = ref('UserPermissionsEnvelope');
  delete read.responses['200'].headers;
  read['x-permission-action'] = 'users:read';
  const put = structuredClone(d.paths['/admin/users/{id}/deactivate'].post);
  put.operationId = 'put_admin_users_id_permissions';
  put.summary = 'Restrict a staff member';
  put.description =
    'Replaces the restrictions on a staff member. It can only take access away from what the role gives. 403 SET_BY_SUPER_ADMIN or ' +
    'AREA_RESTRICTED_FOR_YOU for a General Manager; 409 for your own account.';
  put.parameters = (put.parameters ?? []).filter((x) => !/If-Match|IfMatch|Idempotency/.test(x.$ref ?? x.name ?? ''));
  put.requestBody = { required: true, content: { 'application/json': { schema: ref('UserPermissionsRequest') } } };
  put.responses['200'] = structuredClone(read.responses['200']);
  put['x-permission-action'] = 'users:write';
  d.paths['/admin/users/{id}/permissions'] = { get: read, put };
  added.push('get_admin_users_id_permissions', 'put_admin_users_id_permissions');
}
note('N61 draft.72: new operations to read and replace the restrictions on a staff member; restrictions on GET /me (D-0268)');
// Details a customer cannot change, and correcting a rejected sign-up (PRD 7.4, 7.5; D-0269).
{
  const text = (min, max) => ({ type: 'string', minLength: min, maxLength: max });
  S.CustomerAccountDetailsRequest = {
    type: 'object',
    additionalProperties: false,
    required: ['expectedVersion', 'reason'],
    properties: {
      expectedVersion: { type: 'integer', minimum: 1 },
      reason: text(5, 500),
      mobile: { type: 'string', pattern: '^(\\+91)?[0-9]{10}$' },
      businessName: text(2, 150),
      address: {
        type: 'object',
        additionalProperties: false,
        description: 'Super Admin only, and only on a REJECTED sign-up.',
        required: ['stateId', 'districtId', 'talukaId', 'villageCityId', 'pinCodeId', 'addressLine1'],
        properties: {
          stateId: { type: 'string' },
          districtId: { type: 'string' },
          talukaId: { type: 'string' },
          villageCityId: { type: 'string' },
          pinCodeId: { type: 'string' },
          addressLine1: text(3, 200),
          addressLine2: { type: 'string', maxLength: 200 },
          landmark: { type: 'string', maxLength: 150 },
        },
      },
    },
  };
  const op = structuredClone(d.paths['/admin/customers/{id}/deactivate'].post);
  op.operationId = 'post_admin_customers_id_account_details';
  op.summary = 'Change details the customer cannot, or correct a rejected sign-up';
  op.description =
    'Super Admin and General Manager change the mobile number or business name (the customer is signed out if the mobile changes). The ' +
    'Super Admin may correct the address of a REJECTED sign-up. 409 MOBILE_IN_USE; 412 if the record changed. The e-mail address is not ' +
    'changed here.';
  op.parameters = (op.parameters ?? []).filter((x) => !/If-Match|IfMatch|Idempotency/.test(x.$ref ?? x.name ?? ''));
  op.requestBody = { required: true, content: { 'application/json': { schema: ref('CustomerAccountDetailsRequest') } } };
  op.responses['200'] = structuredClone(d.paths['/admin/customers/{id}'].patch.responses['200']);
  op['x-permission-action'] = 'customers:write';
  d.paths['/admin/customers/{id}/account-details'] = { post: op };
  added.push('post_admin_customers_id_account_details');
}
note('N62 draft.73: new operation post_admin_customers_id_account_details (D-0269)');
// ---------------------------------------------------------------- draft.74: waiting changes, timed publication and earlier versions (D-0275)
{
  defs({
    CatalogueActorBrief: {
      type: 'object',
      additionalProperties: false,
      required: ['fullName', 'role'],
      properties: { fullName: { type: 'string' }, role: { type: 'string' } },
    },
    CataloguePendingChanges: {
      type: 'object',
      additionalProperties: false,
      required: ['fields', 'updatedAt', 'updatedBy'],
      description: 'A change to a published product or category that is not live yet.',
      properties: {
        fields: { type: 'array', items: { type: 'string' }, description: 'The content fields that differ from what is live.' },
        updatedAt: dt,
        updatedBy: ref('CatalogueActorBrief'),
        restoredFrom: { type: 'integer', minimum: 1, description: 'The version this change brings back, if it is a restore.' },
        content: {
          type: 'object',
          additionalProperties: true,
          description: 'The whole waiting content, with the field names of the resource. Given for one record, not in lists.',
        },
      },
    },
    CatalogueScheduleProblems: {
      type: 'object',
      additionalProperties: false,
      required: ['codes', 'at'],
      description: 'Why the last timed publication did not happen. Its time was dropped.',
      properties: { codes: { type: 'array', items: { type: 'string' } }, at: dt },
    },
    CatalogueVersionResource: {
      type: 'object',
      additionalProperties: false,
      required: ['number', 'via', 'current', 'content'],
      properties: {
        number: { type: 'integer', minimum: 1 },
        via: { type: 'string', enum: ['NOW', 'SCHEDULE', 'EARLIER'], description: 'EARLIER: what was live before versions were kept.' },
        current: { type: 'boolean', description: 'True for the version that is live.' },
        publishedAt: dt,
        publishedBy: ref('CatalogueActorBrief'),
        restoredFrom: { type: 'integer', minimum: 1 },
        content: { type: 'object', additionalProperties: true },
      },
    },
    CatalogueDiscardRequest: {
      type: 'object',
      additionalProperties: false,
      required: ['expectedVersion', 'target'],
      properties: {
        expectedVersion: { ...ev },
        target: { type: 'string', enum: ['SCHEDULE', 'CHANGES'], description: 'CHANGES also drops the set time.' },
      },
    },
    CatalogueRestoreRequest: {
      type: 'object',
      additionalProperties: false,
      required: ['expectedVersion', 'versionNo', 'reason'],
      properties: { expectedVersion: { ...ev }, versionNo: { type: 'integer', minimum: 1 }, reason: str(500, 5) },
    },
  });
  for (const n of ['ProductResource', 'CategoryResource'])
    Object.assign(S[n].properties, {
      pendingChanges: ref('CataloguePendingChanges'),
      scheduledPublishAt: { ...dt, description: 'Staff reads: when the draft or the waiting change will be published.' },
      scheduledBy: ref('CatalogueActorBrief'),
      scheduleProblems: ref('CatalogueScheduleProblems'),
    });
  S.PublishRequest.description =
    'publishNow true, or publishAt (at least a minute and at most a year ahead). Price rules take publishNow only: they are timed by effectiveFrom.';
  pageEnvelope('CatalogueVersionResource');
  for (const [kind, resource, noun] of [
    ['products', 'ProductResource', 'product'],
    ['categories', 'CategoryResource', 'category'],
  ]) {
    envelope(resource);
    const base = `/admin/catalogue/${kind}/{id}`;
    const tag = d.paths[`${base}/publish`].post.tags[0];
    add({
      method: 'post',
      path: `${base}/discard`,
      id: `post_admin_catalogue_${kind}_id_discard`,
      tag,
      summary: `Drop the set time or the waiting changes of a ${noun}`,
      desc: `SCHEDULE drops only the set time; CHANGES drops the waiting changes and the time. The live ${noun} is not touched. 409 NOTHING_SCHEDULED or NO_PENDING_CHANGES; 412 stale expectedVersion.`,
      sec: 'admin',
      req: 'CatalogueDiscardRequest',
      res: resource,
      params: ['id'],
      roles: SAGM,
      extraErr: [412],
    });
    add({
      method: 'get',
      path: `${base}/history`,
      id: `get_admin_catalogue_${kind}_id_history`,
      tag,
      summary: `Published versions of a ${noun}, newest first`,
      desc: `Each publish of the ${noun} is kept and never changed. Super Admin, General Manager and Assistant Manager.`,
      sec: 'admin',
      res: 'CatalogueVersionResource',
      list: true,
      params: ['id'],
      roles: [...SAGM, 'ASSISTANT_MANAGER'],
    });
    add({
      method: 'post',
      path: `${base}/restore`,
      id: `post_admin_catalogue_${kind}_id_restore`,
      tag,
      summary: `Bring back an earlier version of a ${noun}`,
      desc: `Super Admin. The version becomes the waiting change of a published ${noun} (nothing is live until it is published), or the draft itself. 409 NOTHING_TO_CHANGE, 412 stale expectedVersion, 422 VERSION_NOT_FOUND.`,
      sec: 'admin',
      req: 'CatalogueRestoreRequest',
      res: resource,
      params: ['id'],
      roles: SA,
      extraErr: [412],
    });
    d.paths[base].patch.description =
      `Full replacement of the editable fields. On a published ${noun} the change waits (pendingChanges) until it is published; saving a change drops a set time.`;
    d.paths[`${base}/publish`].post.description =
      `Publishes the draft ${noun}, or the waiting change of a published one (If-Match required): now, or at publishAt. A timed publication runs on the authority of the person who set it; if it cannot go live the time is dropped and scheduleProblems says why. 409 ${kind === 'products' ? 'PUBLISH_BLOCKED, STATUS_NOT_ALLOWED' : 'ALREADY_PUBLISHED, PARENT_NOT_PUBLISHED, TOO_DEEP, HAS_CHILDREN'}.`;
  }
  for (const kind of ['products', 'categories'])
    for (const [suffix, method, action] of [
      ['discard', 'post', 'discard'],
      ['history', 'get', 'history'],
      ['restore', 'post', 'restore'],
    ]) {
      const op = d.paths[`/admin/catalogue/${kind}/{id}/${suffix}`][method];
      op['x-permission-action'] = `${kind}:${action}`;
      if (method === 'post')
        op['x-audit-event'] = { name: `${kind}.${action}`, fields: ['actor', 'target', 'before', 'after', 'reason', 'requestId'] };
    }
  d.paths['/admin/catalogue/products/{id}/variants'].post.description =
    'Adds new variant codes and updates existing ones; none is removed (switch it off). On a published product the change waits (pendingChanges) like any other edit. expectedVersion is required.';
  d.paths['/admin/catalogue/products/{id}/unpublish'].post.description =
    'Takes a published product off sale. What was waiting becomes its draft; a set time is dropped. Reason recorded.';
}
note('N63 draft.74: waiting changes, timed publication, history and restore for products and categories (D-0275)');
d.paths['/admin/settings/{key}'].patch.description +=
  ' KPI_ROLE_WIDGETS: { hidden: { GENERAL_MANAGER?, ASSISTANT_MANAGER?, MARKETING?: [KPI ids] } }, the dashboard figures a role does not get (Super Admin only; PRD 16.1). The KPI list, the dashboard and the saved card choice leave them out.';
note('N64 draft.75: the KPI_ROLE_WIDGETS setting: dashboard figures switched off per role (D-0276)');
// ---------------------------------------------------------------- draft.76: the support policy (PRD 18.3; D-0278)
{
  d.paths['/admin/settings/{key}'].patch.description +=
    ' TICKET_POLICY: { escalateAfterHours: { priority: { L2, L3 } }, reopen: { staffDays, customerDays }, workingHours: null or { days, from, to, skipClosedDays } } (Super Admin only; PRD 18.3). Nothing moves or can be reopened by a customer until it is saved; the answer adds escalationSince.';
  Object.assign(S.TicketResource.properties, {
    escalatesAt: { type: 'string', format: 'date-time', description: 'Staff only. When this open ticket moves up a level by itself.' },
    reopenableUntil: { type: 'string', format: 'date-time', description: 'Customer only. Until when you may reopen this resolved ticket.' },
  });
  S.TicketReopenRequest = {
    type: 'object',
    required: ['reason'],
    properties: { reason: { type: 'string', minLength: 3, maxLength: 1000 } },
    additionalProperties: false,
  };
  const op = structuredClone(d.paths['/tickets/{id}/messages'].post);
  for (const k of Object.keys(op)) if (k.startsWith('x-')) delete op[k];
  op.operationId = 'post_tickets_id_reopen';
  op['x-permission-action'] = 'self:tickets:reopen';
  op['x-record-scope'] = 'customer-owned';
  op.summary = 'Reopen your resolved ticket';
  op.description =
    'Reopens your own resolved ticket while reopenableUntil has not passed; the reason joins the thread. Only when the published support policy allows customers to reopen. 409 TICKET_NOT_RESOLVED, 409 REOPEN_NOT_AVAILABLE, 409 TOO_MANY_OPEN_TICKETS.';
  op.requestBody.content['application/json'].schema = ref('TicketReopenRequest');
  d.paths['/tickets/{id}/reopen'] = { post: op };
  added.push('post_tickets_id_reopen');
  d.paths['/admin/tickets/{id}/reopen'].post.description =
    'Reopens a resolved ticket (reason required). When the support policy limits how long staff may reopen, later is 409 REOPEN_WINDOW_PASSED.';
}
note(
  'N65 draft.76: support policy: automatic escalation, reopening limits, working hours; customers reopen with post_tickets_id_reopen (D-0278)',
);
{
  // Counter cash, the part of the cash module that needs no invoice (PRD 13.3; D-0281).
  S.CashCollectionRequest.required = ['amountPaise', 'currency', 'receiptReference', 'collectedAt'];
  S.CashCollectionRequest.properties.orderId = { type: 'string' };
  S.CashCollectionResource.required = ['id', 'status', 'amountPaise', 'collectedBy'];
  Object.assign(S.CashCollectionResource.properties, { orderNumber: { type: 'string' }, customerName: { type: 'string' } });
  S.OrderPaymentStatus = {
    type: 'string',
    enum: [...S.PaymentStatus.enum, 'CASH_AWAITING_CONFIRMATION', 'CAPTURED_REFUND_REQUIRED'],
    description:
      'CASH_AWAITING_CONFIRMATION: counter cash is recorded and waits for the customer. CAPTURED_REFUND_REQUIRED: money arrived for an order that could no longer be paid.',
  };
  S.OrderResource.properties.paymentStatus = ref('OrderPaymentStatus');
  S.OrderResource.properties.cashConfirmation = {
    type: 'object',
    required: ['id', 'amountPaise'],
    properties: { id: { type: 'string' }, amountPaise: { type: 'integer', minimum: 1 } },
    additionalProperties: false,
    description: 'Present while recorded cash waits for the customer to confirm it.',
  };
  const create = d.paths['/admin/cash-collections'].post;
  create.description +=
    ' Built so far: Super Admin counter cash only, naming orderId, for the order total, and only while the COUNTER_CASH setting is on (409 COUNTER_CASH_OFF). Needs a recent authenticator code. Cash collected by others needs invoices (501).';
  d.paths['/admin/settings/{key}'].patch.description +=
    ' COUNTER_CASH: { enabled: true or false } (Super Admin only). Counter cash cannot be recorded until it is true.';
  const op = structuredClone(d.paths['/admin/cash-collections/{id}/reject'].post);
  for (const k of Object.keys(op)) if (k.startsWith('x-')) delete op[k];
  op.operationId = 'post_admin_cash_collections_id_withdraw';
  op['x-permission-action'] = 'cash-collections:withdraw';
  op['x-record-scope'] = 'role-policy';
  op.summary = 'Withdraw a cash entry the customer has not answered';
  op.description =
    'Super Admin only. Takes back an entry made by mistake while it still waits for the customer; the order waits for payment again. 409 CASH_NOT_AWAITING.';
  op.requestBody.content['application/json'].schema = ref('ReasonRequest');
  d.paths['/admin/cash-collections/{id}/withdraw'] = { post: op };
  added.push('post_admin_cash_collections_id_withdraw');
}
note(
  'N66 draft.77: counter cash by Super Admin, switched by setting; new post_admin_cash_collections_id_withdraw; invoiceId optional (D-0281)',
);
// ---------------------------------------------------------------- draft.78: offers can be aimed at product categories (PRD 15.1; D-0283)
{
  const field = {
    type: 'array',
    items: { type: 'string' },
    maxItems: 50,
    description: 'Product categories the discount covers, with any listed products. Both empty: every line of the basket (PRD 15.1).',
  };
  S.CouponMutationRequest.properties.categoryIds = { ...field };
  S.CouponResource.properties.categoryIds = { type: 'array', items: { type: 'string' } };
  note('N67 draft.78: coupons carry categoryIds, so an offer can cover whole product categories (D-0283)');
  S.CouponMutationRequest.properties.targeting.properties.districtIds = {
    type: 'array',
    items: { type: 'string' },
    description: 'Districts. With pinCodeIds they are one area choice: any listed PIN code or district qualifies (PRD 15.1).',
  };
  note('N68 draft.78: coupon targeting carries districtIds (D-0284)');
}

// ---------------------------------------------------------------- draft.78: customer statements (PRD 14; D-0285)
{
  Object.assign(S.LedgerAccountResource.properties, {
    addressLabel: { type: 'string', description: 'The name the customer gave the delivery address.' },
    customerName: { type: 'string', description: 'Staff responses only.' },
  });
  S.LedgerStatementResource.properties.nextCursor = { type: 'string', description: 'Present when older entries exist.' };
  d.paths['/customers/me/ledgers/{id}/statement'].get.parameters.push(
    { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100 } },
    { name: 'cursor', in: 'query', required: false, schema: { type: 'string' } },
  );
  d.paths['/admin/ledgers/{id}/opening-balance'].post.description +=
    ' Once per account (409 OPENING_BALANCE_EXISTS); later corrections are adjustments. balancePaise is what the customer owes: debits less credits.';
  d.paths['/admin/ledger-adjustments'].post.description += ' Super Admin only. evidenceAssetIds is not supported yet.';
  note('N69 draft.78: statements built: account names on staff lists, older entries by cursor, one opening balance per account (D-0285)');
}

// ---------------------------------------------------------------- draft.79: customer opening balances can be imported (D-0286)
S.ImportJobResource.properties.importType.enum = ['CUSTOMERS', 'PRODUCTS', 'PRICES', 'OPENING_STOCK', 'LEDGER_OPENING'];
{
  const ref = d.paths['/admin/imports'].post.requestBody.content['application/json'].schema;
  const target = ref.$ref ? S[ref.$ref.split('/').pop()] : ref;
  target.properties.importType.enum = ['CUSTOMERS', 'PRODUCTS', 'PRICES', 'OPENING_STOCK', 'LEDGER_OPENING'];
}
d.paths['/admin/imports'].post.description =
  'Creates an import job for an uploaded file. The file must be an AVAILABLE upload with purpose IMPORT_FILE made by the same person and not used by another job. OPENING_STOCK, PRICES, PRODUCTS and LEDGER_OPENING (customer opening balances) can be imported; other types answer 422 IMPORT_TYPE_NOT_AVAILABLE. Nothing is read or written yet: validate next.';
note('N70 draft.79: import type LEDGER_OPENING, the opening balance of customer delivery addresses (D-0286)');
// ---------------------------------------------------------------- draft.80: wastage and stock issue (PRD 11.2; D-0287)
{
  const category = {
    type: 'string',
    enum: ['ADJUSTMENT', 'WASTAGE', 'STOCK_ISSUE'],
    description: 'Why the stock changes. WASTAGE and STOCK_ISSUE only remove stock. Absent means ADJUSTMENT.',
  };
  S.StockAdjustmentRequest.properties.category = category;
  S.StockAdjustmentResource.properties.category = category;
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node.enum) && node.enum.includes('ADJUSTMENT_OUT') && !node.enum.includes('WASTAGE'))
      node.enum.splice(node.enum.indexOf('ADJUSTMENT_OUT') + 1, 0, 'WASTAGE', 'STOCK_ISSUE');
    for (const v of Object.values(node)) walk(v);
  };
  walk(d);
}
note('N71 draft.80: wastage and stock issue are recorded as their own kinds of stock change (D-0287)');
// ---------------------------------------------------------------- draft.81: more dashboard figures (PRD 16.2; D-0289)
note('N72 draft.81: dashboard figures may be whole percentages (PERCENT) (D-0289)');
// ---------------------------------------------------------------- draft.82: the business's own statements (PRD 14.1; D-0290)
{
  const money = { type: 'integer' };
  const kind = { type: 'string', enum: ['CASH', 'BANK', 'EXPENSE', 'SUPPLIER'] };
  const side = { type: 'string', enum: ['DEBIT', 'CREDIT'] };
  const object = (required, properties) => ({ type: 'object', required, properties, additionalProperties: false });
  Object.assign(S, {
    BookAccountResource: object(['id', 'kind', 'name', 'balancePaise', 'currency', 'createdAt'], {
      id: { type: 'string' },
      kind,
      name: { type: 'string' },
      balancePaise: { ...money, description: 'Debits less credits.' },
      currency: { type: 'string', const: 'INR' },
      createdAt: { type: 'string', format: 'date-time' },
    }),
    BookAccountRequest: object(['kind', 'name'], {
      kind: { type: 'string', enum: ['BANK', 'EXPENSE', 'SUPPLIER'], description: 'The cash statement exists already.' },
      name: { type: 'string', minLength: 2, maxLength: 80 },
    }),
    BookEntryRequest: object(['entryType', 'side', 'amountPaise', 'effectiveDate', 'note'], {
      entryType: { type: 'string', enum: ['OPENING_BALANCE', 'ENTRY'] },
      side,
      amountPaise: { type: 'integer', minimum: 0 },
      effectiveDate: { type: 'string', format: 'date' },
      note: { type: 'string', minLength: 3, maxLength: 500 },
    }),
    BookEntryResource: object(['id', 'entryType', 'side', 'amountPaise', 'postedAt'], {
      id: { type: 'string' },
      entryType: { type: 'string', enum: ['OPENING_BALANCE', 'ENTRY', 'COUNTER_CASH'] },
      side,
      amountPaise: money,
      currency: { type: 'string', const: 'INR' },
      description: { type: 'string' },
      postedAt: { type: 'string', format: 'date-time' },
      createdBy: ref('ActorResource'),
    }),
  });
  S.BookStatementResource = object(['account', 'entries', 'openingBalancePaise', 'closingBalancePaise'], {
    account: ref('BookAccountResource'),
    entries: { type: 'array', items: ref('BookEntryResource') },
    openingBalancePaise: money,
    debitTotalPaise: money,
    creditTotalPaise: money,
    closingBalancePaise: money,
    from: { type: 'string', format: 'date' },
    to: { type: 'string', format: 'date' },
    nextCursor: { type: 'string', description: 'Present when older entries exist.' },
  });
  pageEnvelope('BookAccountResource');
  envelope('BookAccountResource');
  envelope('BookStatementResource');
  const idem = { $ref: '#/components/parameters/IdempotencyKey' };
  const common = { tag: 'Ledgers', sec: 'admin', roles: ['SUPER_ADMIN'] };
  add({
    ...common,
    method: 'get',
    path: '/admin/books',
    id: 'get_admin_books',
    summary: "The business's cash, bank, expense and supplier statements",
    desc: 'Super Admin only. All statements in one page, each with its balance. The cash statement is made on first use.',
    res: 'BookAccountResource',
    list: true,
  });
  add({
    ...common,
    method: 'post',
    path: '/admin/books',
    id: 'post_admin_books',
    summary: 'Add a bank, expense or supplier statement',
    desc: 'Super Admin only, with a recent second check. 409 STATEMENT_EXISTS for the same kind and name. Requires Idempotency-Key.',
    req: 'BookAccountRequest',
    res: 'BookAccountResource',
    status: '201',
    q: [idem],
  });
  add({
    ...common,
    method: 'get',
    path: '/admin/books/{id}/statement',
    id: 'get_admin_books_id_statement',
    summary: 'Entries of one statement',
    desc: 'The latest entries, oldest first. The cash statement includes counter cash from the customer statements, as money in.',
    res: 'BookStatementResource',
    params: ['id'],
    q: [
      { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100 } },
      { name: 'cursor', in: 'query', required: false, schema: { type: 'string' } },
    ],
  });
  add({
    ...common,
    method: 'post',
    path: '/admin/books/{id}/entries',
    id: 'post_admin_books_id_entries',
    summary: 'Add an entry to a statement',
    desc: 'Super Admin only, with a recent critical second check. Entries cannot be changed or removed. One opening balance per statement (409 OPENING_BALANCE_EXISTS). Cash and bank: debit is money in. Expense: debit is money spent. Supplier: credit is money owed to them. Requires Idempotency-Key.',
    req: 'BookEntryRequest',
    res: 'BookAccountResource',
    status: '201',
    params: ['id'],
    q: [idem],
  });
  for (const [path, method, action, audit] of [
    ['/admin/books', 'get', 'books:list'],
    ['/admin/books', 'post', 'books:create', 'books.create'],
    ['/admin/books/{id}/statement', 'get', 'books:view'],
    ['/admin/books/{id}/entries', 'post', 'books:add_entry', 'books.add_entry'],
  ]) {
    const op = d.paths[path][method];
    op['x-permission-action'] = action;
    if (audit) {
      op['x-idempotency-required'] = true;
      op['x-audit-event'] = { name: audit, fields: ['actor', 'target', 'before', 'after', 'reason', 'requestId'] };
    }
  }
  S.ExportRequest.properties.exportType.enum.splice(S.ExportRequest.properties.exportType.enum.indexOf('LEDGER') + 1, 0, 'BOOK');
  d.paths['/admin/exports'].post.description += ' BOOK (filters accountId): one cash, bank, expense or supplier statement.';
}
note("N73 draft.82: the business's cash, bank, expense and supplier statements (D-0290)");
// ---------------------------------------------------------------- draft.83: all of a customer's addresses together (PRD 14.3; D-0293)
{
  const base = S.LedgerStatementResource;
  const properties = { accounts: { type: 'array', items: ref('LedgerAccountResource') }, ...base.properties };
  delete properties.account;
  S.ConsolidatedStatementResource = {
    ...base,
    required: [...(base.required ?? []).filter((k) => k !== 'account'), 'accounts'],
    properties,
  };
  envelope('ConsolidatedStatementResource');
  const q = [
    { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100 } },
    { name: 'cursor', in: 'query', required: false, schema: { type: 'string' } },
  ];
  const off =
    ' 404 while the Super Admin has not switched the view on (setting CONSOLIDATED_STATEMENT). Separate statements stay as they are.';
  add({
    method: 'get',
    path: '/customers/me/statement',
    id: 'get_customers_me_statement',
    sec: 'cust',
    tag: 'Ledgers',
    summary: 'All my addresses together',
    desc: 'One list of the entries of every address, with the balance of all of them.' + off,
    res: 'ConsolidatedStatementResource',
    q,
  });
  add({
    method: 'get',
    path: '/admin/customers/{id}/statement',
    id: 'get_admin_customers_id_statement',
    sec: 'admin',
    tag: 'Ledgers',
    summary: "All of one customer's addresses together",
    desc: 'As the customer view, for staff. Marketing sees only its own customers.' + off,
    res: 'ConsolidatedStatementResource',
    params: ['id'],
    q,
  });
  d.paths['/admin/settings/{key}'].patch.description += ' CONSOLIDATED_STATEMENT: { enabled: true or false } (Super Admin only).';
  d.paths['/customers/me/statement'].get['x-permission-action'] = 'self:ledgers:view';
  d.paths['/customers/me/statement'].get['x-record-scope'] = 'customer-owned';
  d.paths['/admin/customers/{id}/statement'].get['x-permission-action'] = 'ledgers:view';
}
note("N74 draft.83: a customer's statements viewed together, switched by the Super Admin (D-0293)");
// ---------------------------------------------------------------- draft.84: the customer's profile photograph (PRD 7.1; D-0294)
S.CustomerResource.properties.profileImageAssetId = {
  type: 'string',
  description:
    "Only in the customer's own view (GET and PATCH /customers/me): the id of their profile photograph. Absent when there is none.",
};
d.paths['/customers/me'].patch.description +=
  ' profileImageAssetId: a checked PROFILE_IMAGE file uploaded by the customer (or by the staff member editing), otherwise 422 ASSET_NOT_USABLE; an empty value removes the photograph.';
note('N75 draft.84: the profile photograph is returned to its owner and must be a checked photograph of theirs (D-0294)');
// ---------------------------------------------------------------- draft.85: bundle and free-item offers (PRD 15.1; D-0295)
{
  S.CouponMutationRequest.properties.requiredProductIds = {
    type: 'array',
    maxItems: 20,
    items: { type: 'string' },
    description: 'FREE_ITEM: every one of these products must be on the basket before the free item is given.',
  };
  S.CouponMutationRequest.properties.freeQuantity = {
    type: 'integer',
    minimum: 1,
    maximum: 1000,
    description: 'FREE_ITEM: how many sale units of the listed product are free, at most. The customer puts it on the basket.',
  };
  S.CouponResource.properties.requiredProductIds = { type: 'array', items: { type: 'string' } };
  S.CouponResource.properties.freeQuantity = { type: 'integer' };
  S.CouponMutationRequest.properties.discountValue.description =
    'PERCENTAGE: basis points (1 to 10000; 1000 = 10%). FIXED_AMOUNT: paise. PRODUCT_SPECIFIC: basis points off the listed products. BUNDLE: basis points off the listed products (at least two), only when all are on the basket. FREE_ITEM: not used (listed product = the free one). DELIVERY_DISCOUNT: not supported (there is no delivery charge).';
}
note('N76 draft.85: bundle and free-item coupons; coupons carry requiredProductIds and freeQuantity (D-0295)');
// ---------------------------------------------------------------- draft.86: can-be-ordered setting on a product (PRD 8.2; D-0297)
S.ProductMutationRequest.properties.orderable = {
  type: 'boolean',
  description:
    'Whether customers can order it. Separate from visibility. Left out on a change, the saved setting stays; a new product can be ordered.',
};
S.ProductResource.properties.orderable = { type: 'boolean' };
S.CartLineResource.properties.orderable = { type: 'boolean', description: 'Present and false when this line can no longer be ordered.' };
note('N77 draft.86: ProductResource, ProductMutationRequest and CartLineResource carry orderable (D-0297)');
// ---------------------------------------------------------------- draft.87: supplier opening balance import (PRD 19.1; D-0298)
{
  const types = ['CUSTOMERS', 'PRODUCTS', 'PRICES', 'OPENING_STOCK', 'LEDGER_OPENING', 'SUPPLIER_OPENING'];
  S.ImportJobResource.properties.importType.enum = types;
  const ref = d.paths['/admin/imports'].post.requestBody.content['application/json'].schema;
  const target = ref.$ref ? S[ref.$ref.split('/').pop()] : ref;
  target.properties.importType.enum = types;
  d.paths['/admin/imports'].post.description = d.paths['/admin/imports'].post.description.replace(
    'and LEDGER_OPENING (customer opening balances)',
    'LEDGER_OPENING (customer opening balances) and SUPPLIER_OPENING (supplier historical opening balances)',
  );
}
note('N78 draft.87: import type SUPPLIER_OPENING, supplier historical opening balances (D-0298)');
// ---------------------------------------------------------------- draft.88: the business logo, set from the portal (PRD 17.2; D-0300)
{
  const image = { schema: { type: 'string', format: 'binary' } };
  d.paths['/brand/logo'] = {
    get: {
      tags: d.paths['/contact'].get.tags,
      operationId: 'get_brand_logo',
      summary: 'Read the business logo',
      description:
        'Public. The picture itself (JPEG, PNG or WebP) that the Super Admin chose as the logo (setting BRAND_LOGO), or 404 when none is set. GET /contact answers logo.id, which callers add as ?v= so that a new logo is fetched at once. Limit: 600 requests per minute per address.',
      parameters: [],
      responses: {
        200: {
          description: 'The logo.',
          headers: {
            ETag: { description: 'The SHA-256 of the stored file, quoted.', schema: { type: 'string' } },
            'Cache-Control': { schema: { type: 'string' } },
          },
          content: { 'image/jpeg': image, 'image/png': image, 'image/webp': image },
        },
        400: { $ref: '#/components/responses/BadRequest' },
        404: { $ref: '#/components/responses/NotFound' },
        429: { $ref: '#/components/responses/RateLimited' },
        500: { $ref: '#/components/responses/InternalError' },
        503: { $ref: '#/components/responses/ServiceUnavailable' },
      },
      security: d.paths['/contact'].get.security,
      'x-permission-action': 'public:brandLogo:read',
      'x-record-scope': 'public',
    },
  };
  added.push('get_brand_logo');
  S.AppContactResource.properties.logo = {
    type: 'object',
    properties: { id: { type: 'string', pattern: '^[a-f0-9]{24}$' } },
    required: ['id'],
    additionalProperties: false,
  };
  for (const path of ['/assets/upload-intents', '/admin/assets/upload-intents']) {
    const body = d.paths[path].post.requestBody.content['application/json'].schema;
    const target = body.$ref ? S[body.$ref.split('/').pop()] : body;
    if (!target.properties.purpose.enum.includes('BRAND_LOGO')) target.properties.purpose.enum.splice(2, 0, 'BRAND_LOGO');
  }
  d.paths['/admin/settings/{key}'].patch.description +=
    ' BRAND_LOGO: { assetId } of an AVAILABLE upload with purpose BRAND_LOGO, or { assetId: null } to remove it (Super Admin only; PRD 17.2).';
}
note('N79 draft.88: GET /brand/logo (public), the BRAND_LOGO setting and upload purpose (D-0300)');
// ---------------------------------------------------------------- draft.89: the dashboard can compare with the previous period (D-0301)
{
  const get = d.paths['/admin/dashboard'].get;
  get.parameters = get.parameters.filter((p) => p.name !== 'compare');
  get.parameters.push({
    name: 'compare',
    in: 'query',
    required: false,
    description: 'PREVIOUS also gives each figure of the period its value in the period before (PRD 16.3).',
    schema: { type: 'string', enum: ['PREVIOUS'] },
  });
  S.KpiResource.properties.previous = { type: 'number', description: 'The value in the period before; absent for figures of this moment.' };
  S.DashboardResource.properties.comparedWith = {
    type: 'object',
    required: ['from', 'to', 'timeZone', 'sameElapsed'],
    properties: {
      from: { type: 'string', format: 'date' },
      to: { type: 'string', format: 'date' },
      timeZone: { type: 'string', const: 'Asia/Kolkata' },
      sameElapsed: {
        type: 'boolean',
        description: 'The chosen period is still running, so only the same length of the earlier one is counted.',
      },
    },
    additionalProperties: false,
  };
}
note('N80 draft.89: GET /admin/dashboard?compare=PREVIOUS (PRD 16.3; D-0301)');
// ---------------------------------------------------------------------------------------------------------------------------------
// N81 draft.90 (D-0303): a photograph id is accepted only from whoever uploaded it
S.CustomerRegistrationRequest.properties.profileImageAssetId.description =
  'Always refused (422 ASSET_NOT_USABLE): a person who is not signed in has no uploaded file. The photograph is added from the profile screen after approval.';
note('N81 draft.90: a profile photograph id is accepted only from whoever uploaded it; never at registration (SEC-063; D-0303)');

// N82 draft.91 (D-0304): no approval into an area that is no longer served
for (const p of ['/admin/onboarding/{id}/approve', '/admin/onboarding/{id}/override-approve'])
  d.paths[p].post.description +=
    ' 409 AREA_NOT_SERVED: no active address of the customer is in a served area (SEC-064); the registration can still be rejected.';
note('N82 draft.91: approval is refused when no address of the customer is in a served area (D-0304)');

// ---------------------------------------------------------------- draft.92: a place entered by mistake can be removed (D-0305)
{
  const op = structuredClone(d.paths['/admin/customers/{id}/delete'].post);
  op.operationId = 'post_admin_geo_nodes_id_remove';
  op.summary = 'Remove a place that was never used';
  op.description =
    'Removes a State, District, Taluka, Village/City or PIN code entered by mistake, so it can be added again under the right parent. ' +
    'The place must be switched off (409 GEO_PLACE_STILL_ACTIVE) and nothing may ever have used it: no place below it, customer, order, ' +
    'price, product, assignment, advertisement or coupon (409 GEO_PLACE_IN_USE, the uses are listed). Super Admin only.';
  op.tags = d.paths['/admin/geo/nodes'].post.tags;
  op['x-permission-action'] = 'areaPin:delete';
  op['x-record-scope'] = 'ALL';
  op['x-audit-event'] = { ...op['x-audit-event'], name: 'nodes.remove' };
  delete op.responses['200'];
  op.responses = { 204: { description: 'Removed.' }, ...op.responses };
  op.responses['412'] = { ...op.responses['412'], description: 'The record changed since it was read (expectedVersion).' };
  S.GeoNodeRemoveRequest = {
    type: 'object',
    additionalProperties: false,
    required: ['expectedVersion', 'reason', 'confirmed'],
    properties: {
      expectedVersion: { type: 'integer', minimum: 1 },
      reason: { type: 'string', minLength: 5, maxLength: 500 },
      confirmed: { type: 'boolean', const: true },
    },
  };
  op.requestBody = { required: true, content: { 'application/json': { schema: ref('GeoNodeRemoveRequest') } } };
  d.paths['/admin/geo/nodes/{id}/remove'] = { post: op };
  added.push('post_admin_geo_nodes_id_remove');
}
note('N83 draft.92: new operation post_admin_geo_nodes_id_remove (D-0305)');

// N84 draft.93 (D-0309): sales breakdown also by variant and by pricing class (PRD 16.2)
note('N84 draft.93: sales report breakdown by variant and by pricing class (D-0309)');

// N85 draft.94 (D-0311): recording the actual weight is the Super Admin's alone (PRD 10.4)
note('N85 draft.94: POST /admin/orders/{id}/set-actual-quantity is for the Super Admin only (PRD 10.4; D-0006, D-0311)');
// ---------------------------------------------------------------- draft.95: photographs behind a stock adjustment (PRD 11.4; D-0313)
for (const path of ['/assets/upload-intents', '/admin/assets/upload-intents']) {
  const body = d.paths[path].post.requestBody.content['application/json'].schema;
  const target = body.$ref ? S[body.$ref.split('/').pop()] : body;
  if (!target.properties.purpose.enum.includes('STOCK_EVIDENCE')) target.properties.purpose.enum.push('STOCK_EVIDENCE');
}
S.StockAdjustmentRequest.properties.evidenceAssetIds = {
  type: 'array',
  maxItems: 5,
  uniqueItems: true,
  items: { type: 'string', pattern: '^[a-f0-9]{24}$' },
  description: 'Uploads of purpose STOCK_EVIDENCE that the caller sent and completed. One upload belongs to one adjustment.',
};
S.StockAdjustmentResource.properties.evidenceAssetIds = { type: 'array', maxItems: 5, items: { type: 'string' } };
d.paths['/admin/inventory/adjustments'].post.description +=
  ' 422 EVIDENCE_REQUIRED when the setting STOCK_EVIDENCE says so and none is sent; 422 EVIDENCE_NOT_VALID or EVIDENCE_ALREADY_USED for a file that cannot be used.';
d.paths['/admin/settings/{key}'].patch.description +=
  ' STOCK_EVIDENCE: { required: true or false } (Super Admin only; PRD 11.4). Absent means a photograph is optional.';
d.paths['/assets/{id}/content'].get.description +=
  ' A photograph behind a stock adjustment is served only to management users who may read stock.';
note('N86 draft.95: upload purpose STOCK_EVIDENCE, the setting of the same name, and evidenceAssetIds on adjustments (D-0313)');
// ---------------------------------------------------------------- draft.96: who and from what, on each audit event (PRD 19.2; D-0317)
S.AuditEventResource.properties.actorUsername = { type: 'string', description: 'The username (email) of a staff actor.' };
S.AuditEventResource.properties.application = { type: 'string', maxLength: 512, description: 'The browser or app that sent the request.' };
note('N87 draft.96: AuditEventResource gains actorUsername and application (D-0317)');
// ---------------------------------------------------------------- draft.97: the brand colours the Super Admin chose (PRD 17.2; D-0319)
{
  const shade = { type: 'string', pattern: '^#[0-9A-F]{6}$' };
  const set = {
    type: 'object',
    required: ['primary', 'primary2', 'onPrimary', 'focus', 'accent', 'accent2', 'accentStrong', 'onAccent'],
    properties: Object.fromEntries(
      ['primary', 'primary2', 'onPrimary', 'focus', 'accent', 'accent2', 'accentStrong', 'onAccent'].map((k) => [k, shade]),
    ),
    additionalProperties: false,
  };
  S.AppContactResource.properties.theme = {
    type: 'object',
    required: ['light', 'dark'],
    properties: { light: set, dark: structuredClone(set) },
    additionalProperties: false,
    description: 'The colours that replace the built-in ones, light and dark. Absent while none are chosen.',
  };
  d.paths['/admin/settings/{key}'].patch.description +=
    ' BRAND_COLOURS: { primary: "#RRGGBB", accent: "#RRGGBB" }, refused when the text would be hard to read, or both null to go back (Super Admin only; PRD 17.2).';
}
note('N88 draft.97: GET /contact also answers theme; the BRAND_COLOURS setting (D-0319)');

// draft.106: the staff copy of an invoice (D-0335); added here so that its permissions are annotated with the rest
if (!d.paths['/admin/orders/{id}/invoice']) {
  const op = JSON.parse(JSON.stringify(d.paths['/invoices/{id}/download'].get));
  op.operationId = 'get_admin_orders_id_invoice';
  op.security = JSON.parse(JSON.stringify(d.paths['/admin/orders/{id}'].get.security));
  op.summary = 'Invoice PDF of a paid order (staff)';
  op.description =
    'The invoice of one paid order as a PDF, for staff who may see the order. Issues it first if it is due. 404 while the order is not paid or the company details are not complete.';
  d.paths['/admin/orders/{id}/invoice'] = { get: op };
  added.push('get_admin_orders_id_invoice');
}
// draft.107: the invoice that cash is collected against (D-0336)
if (!d.paths['/admin/orders/{id}/invoice'].post) {
  const sibling = d.paths['/admin/orders/{id}/approve'].post;
  d.paths['/admin/orders/{id}/invoice'].post = {
    tags: d.paths['/admin/orders/{id}/invoice'].get.tags,
    operationId: 'post_admin_orders_id_invoice',
    summary: 'Issue the invoice for an order about to be paid in cash',
    description:
      'Marketing (own customers) and Super Admin. Issues the invoice of an approved, unpaid order so that cash can be collected against it (PRD 13.3); asking again returns the same invoice. The order can then no longer be changed; cancelling it cancels the invoice. 409 ORDER_NOT_PAYABLE; 409 INVOICE_NOT_READY with the reasons while the company details or a product code are missing.',
    security: JSON.parse(JSON.stringify(sibling.security)),
    'x-permission-action': d.paths['/admin/cash-collections'].post['x-permission-action'],
    'x-audit-event': true,
    'x-record-scope': d.paths['/admin/cash-collections'].post['x-record-scope'],
    parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }, { $ref: '#/components/parameters/CsrfToken' }],
    responses: {
      201: {
        description: 'Invoice',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/InvoiceResourceEnvelope' } } },
      },
      ...Object.fromEntries(Object.entries(sibling.responses).filter(([code]) => Number(code) >= 400)),
    },
  };
  added.push('post_admin_orders_id_invoice');
}
// draft.115: a customer with records can be closed while they are kept (D-0355). Staff deletion keeps the narrower request.
{
  const S = d.components.schemas;
  S.CustomerDeleteRequest = structuredClone(S.AdminDeleteRequest);
  S.CustomerDeleteRequest.properties.keepRecords = {
    type: 'boolean',
    description: 'True: close an account that has records, erase contact details and sign-in, keep the records.',
  };
  const op = d.paths['/admin/customers/{id}/delete'].post;
  op.requestBody.content['application/json'].schema = { $ref: '#/components/schemas/CustomerDeleteRequest' };
}
// draft.114: the credit note operations (D-0353); added here so that their permissions are annotated with the rest
{
  if (!d.paths['/admin/refunds/{id}/credit-note']) {
    const sibling = d.paths['/admin/refunds'].post;
    const idParam = { name: 'id', in: 'path', required: true, schema: { type: 'string' } };
    d.paths['/admin/refunds/{id}/credit-note'] = {
      post: {
        tags: sibling.tags,
        operationId: 'post_admin_refunds_id_credit_note',
        summary: 'Issue the GST credit note of a completed refund',
        description:
          'Super Admin. One credit note per refund; asking again returns the same one. The returned amount is spread over the lines of the invoice in proportion. 409 REFUND_NOT_PROCESSED, REFUND_OF_EXTRA_PAYMENT, NO_INVOICE_TO_CREDIT, CREDIT_TOO_LARGE.',
        security: JSON.parse(JSON.stringify(sibling.security)),
        'x-permission-action': sibling['x-permission-action'],
        'x-audit-event': true,
        'x-record-scope': sibling['x-record-scope'],
        parameters: [idParam, { $ref: '#/components/parameters/CsrfToken' }],
        responses: {
          201: {
            description: 'Credit note',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/CreditNoteResourceEnvelope' } } },
          },
          ...Object.fromEntries(
            Object.entries(sibling.responses).filter(([code]) => [400, 401, 403, 404, 409, 429, 500].includes(Number(code))),
          ),
          404: d.paths['/admin/orders/{id}/approve'].post.responses['404'],
        },
      },
    };
    for (const [path, from, id, summary] of [
      ['/admin/credit-notes/{id}/download', '/admin/orders/{id}/invoice', 'get_admin_credit_notes_id_download', 'Credit note PDF (staff)'],
      ['/credit-notes/{id}/download', '/invoices/{id}/download', 'get_credit_notes_id_download', 'Download own credit note PDF'],
    ]) {
      const op = JSON.parse(JSON.stringify(d.paths[from].get));
      op.operationId = id;
      op.summary = summary;
      op.description = 'The credit note as a PDF, in English or Hindi.';
      d.paths[path] = { get: op };
      added.push(id);
    }
    added.push('post_admin_refunds_id_credit_note');
  }
}
const az = annotateAuthz(d);
note(
  `M02 x-record-scope closed: 'role-policy' means the per-role scope is in x-authz-scope and comes from rolePermissionPolicies (D-0011); ` +
    `${az.management} management, ${az.customer} customer, ${az.self} self, ${az.public} public, ${az.handoff} hand-off, ${az.deprecated} deprecated operations mapped; ` +
    `x-required-roles re-derived from the policy on ${az.rolesChanged} operations; x-self-approval-policy:false on ${az.selfApprovalOps} operations`,
);
note('M02b deprecated admin onboarding submit no longer advertised as public (v1.0 had security: [] and all four roles)');
// Public account routes (owner 2026-12-08 17:08 IST, "do the recommended"): uniform answers, allowed statuses, rate limits (D-0080).
const pub = annotatePublicRoutes(d);
note(
  `D21 public routes: ${pub.routes} operations now answer identically whether or not an account exists (404, 409, 410, 423 and other revealing statuses removed; RegistrationAcknowledgement and ActionResult replaced by PublicAcknowledgement on these routes); x-rate-limit and x-public-route-policy derived from packages/shared (recommended defaults, not owner values)`,
);
note('M03 x-field-policy NOT YET ADDED');

// Owner Q-02 (2026-12-08, 16:29 IST): Super Admin and General Manager create, edit and publish base prices. The v1.0 text said the opposite.
{
  // v1.0 carried the old rule; on 2026-12-08 the v1.0 text was corrected in place (D-0081). Either wording is replaced by the v1.1 text.
  const STALE_SCOPES = [
    'Super Admin only; no GM base-price modification.',
    'Super Admin and General Manager create, edit and publish; Assistant Manager reads (owner Q-02, amended 2026-12-08).',
  ];
  let n = 0;
  for (const item of Object.values(d.paths))
    for (const op of Object.values(item)) {
      if (!op || typeof op !== 'object' || !STALE_SCOPES.includes(op['x-data-scope'])) continue;
      op['x-data-scope'] = 'Super Admin and General Manager create, edit and publish; Assistant Manager reads (owner Q-02, D-0073).';
      n++;
    }
  const rules = d['x-contract-notes'].commercialRules;
  const i = rules.findIndex(
    (r) =>
      r === 'only Super Admin manages base prices' ||
      r === 'Super Admin and General Manager create, edit and publish base prices (owner Q-02, amended 2026-12-08)',
  );
  must(i >= 0, 'commercialRules base price line');
  rules[i] = 'Super Admin and General Manager create, edit and publish base prices (owner Q-02)';
  note(
    `M-Q02 stale text "Super Admin only; no GM base-price modification" replaced on ${n} pricing operations and in x-contract-notes.commercialRules`,
  );
}

for (const n of [
  'DeviceResourcePageEnvelope',
  'NotificationRoutingResourcePageEnvelope',
  'OfferResourceEnvelope',
  'TicketThreadResourcePageEnvelope',
])
  delete S[n];
// ---------------------------------------------------------------- draft.9: sign-in, sessions and management MFA as built (D-0088..D-0093)
// Found while building the handlers: the v1.0 text could not describe what the server must do. Each fix is recorded in DECISIONS.
// 1. Access tokens are opaque random strings stored as hashes, not JWTs (D-0091): the contract said "JWT".
d.components.securitySchemes.bearerAuth.bearerFormat = 'opaque';
d.components.securitySchemes.bearerAuth.description =
  'Opaque access token (not a JWT), 10 minutes by default. Customer/mobile: a rotating refresh token renews it; the refresh token stays in OS secure storage and reusing an old one ends the session. Management users on the browser use the __Host-kpf_admin cookie plus the CSRF header; the same token is also accepted as a Bearer token for non-browser clients.';
// 2. Enrolment must hand the authenticator seed to the person once; confirmation must hand over the recovery codes once.
S.MfaEnrolResource = {
  type: 'object',
  required: ['challengeId', 'methods', 'expiresAt', 'provisioning'],
  properties: {
    ...S.AuthChallengeResource.properties,
    provisioning: {
      type: 'object',
      required: ['secret', 'otpauthUri'],
      description: 'Shown once, to the signed-in person only. Never logged, never returned again. Stored sealed on the server.',
      properties: { secret: { type: 'string', writeOnly: true }, otpauthUri: { type: 'string', writeOnly: true } },
      additionalProperties: false,
    },
  },
  additionalProperties: false,
};
S.MfaConfirmResource = {
  type: 'object',
  required: ['challengeId', 'methods', 'expiresAt', 'recoveryCodes'],
  properties: {
    ...S.AuthChallengeResource.properties,
    recoveryCodes: {
      type: 'array',
      minItems: 10,
      maxItems: 10,
      description: 'Ten one-use recovery codes, shown once. Only hashes are kept. Each works once in place of an authenticator code.',
      items: { type: 'string', writeOnly: true },
    },
  },
  additionalProperties: false,
};
for (const n of ['MfaEnrolResource', 'MfaConfirmResource'])
  S[n + 'Envelope'] = {
    type: 'object',
    required: ['data', 'requestId'],
    properties: { data: ref(n), requestId: { type: 'string' } },
    additionalProperties: false,
  };
d.paths['/auth/admin/mfa/enrol'].post.responses['200'].content['application/json'].schema = ref('MfaEnrolResourceEnvelope');
d.paths['/auth/admin/mfa/confirm'].post.responses['200'].content['application/json'].schema = ref('MfaConfirmResourceEnvelope');
d.paths['/auth/admin/mfa/enrol'].post.description =
  'Start management MFA enrolment (authenticator app, TOTP). Returns the seed and an otpauth URI once. Only TOTP is available; WEBAUTHN answers 422 MFA_METHOD_UNSUPPORTED. 409 MFA_ALREADY_ENROLLED when an authenticator is already active: there is no self-service reset (OPEN-18).';
d.paths['/auth/admin/mfa/confirm'].post.description =
  'Confirm TOTP enrolment with a first code. On success the session stops being activation-only and the ten recovery codes are returned once.';
// 3. The challenge route finishes a sign-in, and it is also the re-authentication ("step-up") call for a signed-in session.
S.MfaChallengeRequest.properties.challengeId.description =
  'The challengeId from POST /auth/admin/login to finish that sign-in, or the literal "reauth" with a signed-in management session to re-authenticate (refreshes the recent-authentication time that step-up actions check).';
d.paths['/auth/admin/mfa/challenge'].post.description =
  'Without a session: finish a sign-in that stopped at MFA_CHALLENGE (answer: AdminLoginResult with the session; a code cannot be used twice, a challenge works once, at most 5 tries). With a management session and challengeId "reauth": re-authenticate (answer: AuthChallengeResource). The code is an authenticator code or an unused recovery code.';
d.paths['/auth/admin/mfa/challenge'].post.responses['200'].content['application/json'].schema = {
  oneOf: [ref('AdminLoginResultEnvelope'), ref('AuthChallengeResourceEnvelope')],
};
// 4. The bank-number version check is the body's expectedVersion; the operation has no If-Match header.
d.paths['/admin/cash-collections/{id}/bank-transaction-number'].post.responses['412'] = {
  description: 'The entry changed since the version in `expectedVersion` was read; reload and try again.',
  content: { 'application/problem+json': { schema: ref('Problem') } },
};
// 5. What registration can refuse before it stores anything.
d.paths['/auth/customer/register'].post.description +=
  ' A password that fails the password rules answers 422 PASSWORD_REJECTED, and a PIN code the farm does not serve answers 422 PIN_NOT_SERVICEABLE; neither stores anything and neither reveals whether an account exists. Until the geography master is loaded no PIN is served, so registration answers 422 (nothing is assumed about PIN coverage).';
note(
  'N02 draft.9: opaque access tokens (not JWT); MfaEnrolResource and MfaConfirmResource carry the seed and recovery codes once; mfa/challenge also re-authenticates with challengeId "reauth"; bank-number 412 refers to expectedVersion; registration 422 cases described',
);

// ---------------------------------------------------------------- draft.10: MFA reset custodian (owner 2026-12-08 19:08 IST, OPEN-18)
note(
  'N03 draft.10: POST /admin/users/{id}/mfa/reset added (Super Admin only, critical step-up, Idempotency-Key); my-sessions operations are served as written',
);
// ---------------------------------------------------------------- draft.11: found by the response-conformance check (D-0099)
// The bank-number operation answers with the entry's version because the next change must send it back as expectedVersion
// (412 otherwise). CashCollectionResource forbade extra fields and did not declare it, so the real answer did not match the contract.
S.CashCollectionResource.properties.version = {
  type: 'integer',
  description: 'Concurrency version of the entry. Send it back as expectedVersion on the next change (bank transaction number).',
};
note(
  'N04 draft.11: CashCollectionResource declares version (the server returns it; the next bank-number change needs it as expectedVersion)',
);
// ---------------------------------------------------------------- draft.12: customer sign-in by email or mobile number (D-0100)
// PRD 7.2 allows "the configured combination of username, email address or mobile number with password"; the owner approved the
// suggestion to sign in with email or mobile number (18:25 IST). One field, "identifier", replaces "email" in the customer request.
// An "@" means email, anything else must be an Indian mobile number. Management sign-in (AdminLoginRequest) stays email only.
S.LoginRequest.required = ['identifier', 'password'];
delete S.LoginRequest.properties.email;
S.LoginRequest.properties = {
  identifier: {
    type: 'string',
    minLength: 6,
    maxLength: 254,
    description:
      'The email address OR the Indian mobile number the account was registered with (10 digits, optionally with +91 in front, no spaces inside). Text containing "@" is read as an email address, anything else as a mobile number. Leading and trailing spaces are ignored. Only the main mobile number counts, never the alternate one. Whatever is wrong with it, the answer is the same 401.',
  },
  ...S.LoginRequest.properties,
};
{
  const login = d.paths['/auth/login'].post;
  login.summary = 'Email or mobile number + password login';
  login.description =
    'Email or mobile number + password login (customers). The body field `identifier` is an email address or an Indian mobile number; a wrong identifier, a wrong password, a locked account and an account in a status with no session all answer the same 401 INVALID_CREDENTIALS, so the answer says nothing about whether an account exists. No OTP: there is no one-time-code sign-in (PRD 7.2). Management users sign in with `POST /auth/admin/login` by email only. Server validates account state, fixed customer-type enum, permission scopes and current business configuration. Prices, tax and payment states are server-authoritative.';
}
note(
  'N05 draft.12: LoginRequest takes identifier (email or Indian mobile number) in place of email; management sign-in unchanged (email only); no operation added or removed',
);
// ---------------------------------------------------------------- draft.13: the upload pipeline (D-0102)
// Found while building it: (1) no operation received the bytes, (2) AssetCompleteRequest requires uploadToken but nothing returned
// one, (3) the management intent answered with a generic action result that cannot carry the upload address, (4) nothing said how
// an upload can be refused. Fixes: PUT /assets/{id}/content added above; the token travels in requiredHeaders (X-Upload-Token) and is
// copied into the complete request; both intent operations answer with AssetUploadResource; the refusals are described.
d.components.parameters.UploadToken = {
  name: 'X-Upload-Token',
  in: 'header',
  required: true,
  schema: { type: 'string', minLength: 16, maxLength: 512 },
  description:
    'The one-time token returned in requiredHeaders of the upload intent. Never logged. Also sent as uploadToken when completing.',
};
{
  const intentText =
    ' Returns where and how to send the file: uploadUrl is the absolute address of PUT /assets/{id}/content, requiredHeaders lists the headers to send exactly (Content-Type, and X-Upload-Token, the one-time token that must also be sent as uploadToken when completing), expiresAt is when the intent stops working, maxBytes is the largest file accepted for the purpose, and status is PENDING_UPLOAD. Nothing is accepted from the caller about where the file is stored. 422 UPLOAD_REJECTED with meta.reason: PURPOSE_NOT_SUPPORTED, TYPE_NOT_ALLOWED, EXTENSION_MISMATCH, FILE_NAME_NOT_USABLE, SIZE_NOT_VALID or FILE_TOO_LARGE (a fixed code, never the submitted text). Accepted types, extensions and size caps are server settings that depend on the purpose; the file name is only a label.';
  const admin = d.paths['/admin/assets/upload-intents'].post;
  admin.responses['200'].content['application/json'].schema = ref('AssetUploadResourceEnvelope');
  admin.description += intentText;
  d.paths['/assets/upload-intents'].post.description += intentText;
  d.paths['/assets/{id}/complete'].post.description +=
    ' Send the uploadToken from the intent and the SHA-256 of the file as you sent it. The server compares the checksum with the bytes it received, checks the real type from the file content (never from the name or the declared type alone), re-encodes pictures to remove hidden data, scans where a scanner is configured, and only then makes the file AVAILABLE; the answer carries that status. 409 UPLOAD_NOT_RECEIVED when no bytes arrived yet; 422 UPLOAD_REJECTED with meta.reason (CHECKSUM_MISMATCH, TYPE_MISMATCH, NOT_A_VALID_FILE, IMAGE_TOO_LARGE, ACTIVE_CONTENT, MALWARE_FOUND, EXPIRED) ends the upload for good; 503 SCANNER_UNAVAILABLE means try again later. Completing a file that is already AVAILABLE answers the same 200 again. width and height are optional hints: the server measures the picture itself and its numbers win.';
  S.AssetUploadResource.properties.requiredHeaders.description =
    'Headers to send with the file, exactly as given. Includes Content-Type and X-Upload-Token (copy the token into uploadToken when completing).';
  S.AssetUploadResource.properties.status.description =
    'PENDING_UPLOAD (waiting for the bytes), UPLOADED (received, not yet checked), SCANNING (being checked), AVAILABLE (checked and stored privately), REJECTED (refused). Only AVAILABLE files can be used.';
  S.AssetUploadResource.properties.checksumRequired.description = 'Always true: complete must carry the SHA-256 of the file.';
}
note(
  'N06 draft.13: PUT /assets/{id}/content added (raw bytes; X-Upload-Token header; 413/415/410/403 UPLOAD_TOKEN_INVALID); upload intents answer AssetUploadResource (the management intent answered ActionResult, which cannot carry uploadUrl); complete and intent refusals described (422 UPLOAD_REJECTED meta.reason, 409 UPLOAD_NOT_RECEIVED, 503 SCANNER_UNAVAILABLE); token carried in requiredHeaders',
);
// ---------------------------------------------------------------- draft.14: the location master (D-0103)
// Found while building it: (1) GeoNodeResource.level said PINCODE but the request and the Blueprint say PIN_CODE, (2) the resource had
// no version although PATCH needs If-Match, and no sortOrder, (3) POST and PATCH carried list filters (level, parentId, status) as
// query parameters that mean nothing for a write, (4) no limits on code or names, (5) nothing said what is refused.
S.GeoNodeResource.properties.level.enum = ['STATE', 'DISTRICT', 'TALUKA', 'VILLAGE_CITY', 'PIN_CODE'];
S.GeoNodeResource.properties.sortOrder = {
  type: 'integer',
  minimum: 0,
  maximum: 99999,
  description: 'Position among the places with the same parent: lower numbers first, then by code. 0 when none was set.',
};
S.GeoNodeResource.properties.version = {
  type: 'integer',
  minimum: 1,
  description:
    'Send it in If-Match (as a quoted number, for example "3") when changing the place; the ETag header carries the same number. Shown to management only: the public pickers leave it out, and createdAt and updatedAt with it.',
};
S.GeoNodeResource.properties.parentId.description =
  'The place directly above (State has none, so the field is left out). A PIN code is a child of a Village/City.';
S.GeoNodeRequest.description =
  'One shape for creating and for changing a place. Create: level, code and parentId set the place for good; a State has parentId null, every other level needs the id of a place one level up. Change (PATCH): level, code and parentId must equal what is stored (a place never moves and never changes its code); name, status and sortOrder may change. A PIN code is six digits that do not start with 0; every other code is 1 to 20 letters, digits, hyphens or underscores (letters are stored in capitals). A code is unique within its level, so a PIN code appears once in the whole master.';
S.GeoNodeRequest.properties.level.description = 'STATE, DISTRICT, TALUKA, VILLAGE_CITY or PIN_CODE, each below the one before.';
S.GeoNodeRequest.properties.code = {
  type: 'string',
  minLength: 1,
  maxLength: 20,
  description: 'PIN_CODE: six digits, not starting with 0. Other levels: 1 to 20 letters, digits, hyphens or underscores.',
};
S.GeoNodeRequest.properties.name.properties.en = { type: 'string', minLength: 1, maxLength: 150 };
S.GeoNodeRequest.properties.name.properties.hi = {
  type: 'string',
  minLength: 1,
  maxLength: 150,
  description: 'Hindi name in Devanagari. Both names are required.',
};
S.GeoNodeRequest.properties.parentId.description = 'Id of the place one level up; null for a State.';
S.GeoNodeRequest.properties.status.description =
  'ACTIVE or INACTIVE. A place is usable only while it and every place above it are ACTIVE; switching a place off hides what is below it without changing the status stored there, and switching it on again brings it back.';
S.GeoNodeRequest.properties.sortOrder = {
  type: 'integer',
  minimum: 0,
  maximum: 99999,
  description: 'Optional. On create, 0 when left out. On change, left out means unchanged.',
};
for (const [pth, method] of [
  ['/admin/geo/nodes', 'post'],
  ['/admin/geo/nodes/{id}', 'patch'],
]) {
  const op = d.paths[pth][method];
  op.parameters = op.parameters.filter((x) => x.in !== 'query');
  op.responses['200'].headers = {
    ETag: { schema: { type: 'string' }, description: 'The version of the place after this call, quoted, for the next If-Match.' },
  };
}
{
  const list =
    ' Only places that are ACTIVE are listed, and only while every place above them is ACTIVE too. Sorted by sortOrder, then code. The query value naming the place above must be an id (422 VALIDATION_ERROR otherwise); an id that is unknown, belongs to another level or is switched off gives an empty list, the same answer in every case. Public: no sign-in. Limited to 300 requests a minute for each address (429).';
  d.paths['/geo/states'].get.description += ' The top of the pickers.' + list;
  d.paths['/geo/districts'].get.description += list;
  d.paths['/geo/talukas'].get.description += list;
  d.paths['/geo/villages'].get.description += list;
  d.paths['/geo/pincodes'].get.description += list;
  d.paths['/admin/geo/nodes'].get.description +=
    ' Lists places of every status for the people who maintain the master (Super Admin, General Manager, Assistant Manager). Filters: level (a level name), parentId (an id) and status (ACTIVE or INACTIVE); a value that is not one of those is 422 VALIDATION_ERROR. Sorted by sortOrder, then code, then level. Each item carries version, createdAt and updatedAt.';
  d.paths['/admin/geo/nodes'].post.description +=
    ' Super Admin only (PRD 8.1). 422 VALIDATION_ERROR with meta.errors[{path, message}] where message is a fixed code: LEVEL_NOT_VALID, CODE_NOT_VALID, PIN_CODE_NOT_VALID, NAME_NOT_VALID, STATUS_NOT_VALID, SORT_ORDER_NOT_VALID, PARENT_NOT_ALLOWED (a State with a parent), PARENT_REQUIRED, PARENT_NOT_FOUND (no such place, or not one level up). 409 GEO_NODE_EXISTS when the level and code are already used. Answers the place with its ETag. The change and its audit event are saved together.';
  d.paths['/admin/geo/nodes/{id}'].patch.description +=
    ' Super Admin only. Needs If-Match with the version you loaded (428 without it, 412 VERSION_MISMATCH when the place changed meanwhile). The body is the same as for create; level, code and parentId must equal the stored values (422 LEVEL_CANNOT_CHANGE, CODE_CANNOT_CHANGE, PARENT_CANNOT_CHANGE), the rest are the codes listed for create. If nothing changes the answer is the stored place and no new version is made. Switching a place off is refused with 409 GEO_AREA_HAS_PENDING_ORDERS while orders for it are pending (PRD 8.3; until the orders module exists no order can be pending, so nothing is refused yet). Unknown or malformed id: 404.';
  d.paths['/auth/customer/register'].post.description +=
    ' The address names five places (stateId, districtId, talukaId, villageCityId, pinCodeId). It is accepted only when all five exist, each is a child of the one before and all are ACTIVE; anything else, including an empty master, answers 422 PIN_NOT_SERVICEABLE.';
}
note(
  'N07 draft.14: GeoNodeResource.level PINCODE -> PIN_CODE (matches the request and the Blueprint); GeoNodeResource gains sortOrder and version; GeoNodeRequest gains sortOrder and length limits (code 1-20, names 1-150); the list filters removed from POST and PATCH; ETag documented on create and update; refusals described; registration accepts an address only when its five places form an active chain',
);
// ---------------------------------------------------------------- draft.15: the review queue and the customer's own profile (D-0104)
// Found while building it: (1) a rejected customer must see the reason (PRD 7.4) but CustomerResource has nowhere to carry it,
// (2) GET /admin/onboarding/{id} carried list filters as query parameters, (3) approve asked for the version twice (If-Match header
// AND expectedVersion in the body) while reject and override-approve use the body only, (4) nothing bounded the profile photograph
// id or the consent version strings, so a value the contract accepted could be refused by the database, (5) refusals not described.
S.CustomerResource.properties.rejectionReason = {
  type: 'string',
  maxLength: 1000,
  readOnly: true,
  description:
    'Why the registration was rejected. Present only while the account is REJECTED. Shown to the customer in their own profile (GET /customers/me) and to reviewers; never put in an email.',
};
for (const [schema, prop] of [
  ['CustomerRegistrationRequest', 'profileImageAssetId'],
  ['CustomerRegistrationProfile', 'profileImageAssetId'],
  ['HandoffDraftPatchRequest', 'profileImageAssetId'],
  ['HandoffDraftResource', 'profileImageAssetId'],
  ['CustomerProfilePatch', 'profileImageAssetId'],
]) {
  must(S[schema]?.properties?.[prop], `${schema}.${prop} missing`);
  S[schema].properties[prop].maxLength = 64;
}
// The registration already limits the GSTIN to 15 capital letters or digits; the profile patch took any string while the
// collection validator refuses more than 15 characters, so a long GSTIN sent to PATCH /customers/me would have been a 500.
must(S.CustomerProfilePatch?.properties?.gstin?.type === 'string', 'CustomerProfilePatch.gstin exists as a plain string');
S.CustomerProfilePatch.properties.gstin.pattern = '^[0-9A-Z]{15}$';
for (const prop of ['termsVersion', 'privacyNoticeVersion']) {
  S.ConsentInput.properties[prop].minLength = 1;
  S.ConsentInput.properties[prop].maxLength = 40;
}
{
  const byId = d.paths['/admin/onboarding/{id}'].get;
  byId.parameters = byId.parameters.filter((x) => x.in === 'path');
  const approve = d.paths['/admin/onboarding/{id}/approve'].post;
  approve.parameters = approve.parameters.filter((x) => x.$ref !== '#/components/parameters/IfMatch');
  const REFUSALS =
    ' Refusals: 404 NOT_FOUND (no such registration, for a General Manager or Super Admin), 412 VERSION_MISMATCH (expectedVersion is not the current version), 409 ONBOARDING_STATE_INVALID (the registration is not in the state this decision needs), 422 with a fixed code: ';
  d.paths['/admin/onboarding'].get.description +=
    ' Oldest first. status is PENDING_APPROVAL (the default), ACTIVE or REJECTED, the review outcome; any other value is 422 VALIDATION_ERROR (STATUS_NOT_VALID). pinCodeId must be an id (ID_NOT_VALID). A registration appears here only after the customer has verified their email (or submitted a hand-off): before that there is no profile to review. A Marketing caller sees only registrations they onboarded in a PIN code assigned to them, and nothing when none is assigned.';
  d.paths['/admin/onboarding/{id}'].get.description +=
    ' The status is the review outcome; customer.status is the account status. The version to send back in expectedVersion is version. A Marketing caller asking for a registration outside their scope, or one that does not exist, gets the same 403 SCOPE_DENIED.';
  approve.description +=
    ' General Manager or Super Admin, state PENDING_APPROVAL only. The version is carried by expectedVersion in the body (there is no If-Match header on this operation, as for reject and override-approve). approvedCustomerTypes must be a non-empty, duplicate-free subset of requestedCustomerTypes.' +
    REFUSALS +
    'TYPES_NOT_VALID, TYPE_NOT_REQUESTED, REMARKS_NOT_VALID. The customer is told by email that the account was approved.';
  d.paths['/admin/onboarding/{id}/reject'].post.description +=
    ' General Manager or Super Admin, state PENDING_APPROVAL only. The reason is mandatory (5 to 1000 characters after trimming) and is shown to the customer in the app; the email says only that the registration was not approved.' +
    REFUSALS +
    'REASON_REQUIRED.';
  d.paths['/admin/onboarding/{id}/override-approve'].post.description +=
    ' Super Admin only, state REJECTED only: approves the registration as submitted, with exactly the requested customer types. The reason (5 to 1000 characters) is kept in the approval history.' +
    REFUSALS +
    'REASON_REQUIRED. There is still no operation to correct a rejected profile and resubmit it (D-0104, OPEN-21).';
  d.paths['/customers/me'].get.description +=
    ' Works while the account is PENDING_APPROVAL, ACTIVE, REJECTED or SUSPENDED, so a customer who is not yet approved can see their profile and status (the app shows "Not Activated"), and a rejected customer can read rejectionReason. The approver is not shown. approvedCustomerTypes is present only after approval.';
  d.paths['/customers/me'].patch.description +=
    ' ACTIVE accounts only (403 otherwise). Only the fields in CustomerProfilePatch can be sent; mobile number, email address and business name cannot be changed here (PRD 7.5). Nothing differing from what is stored means no new version and no audit event. There is no If-Match: two simultaneous edits are both applied.';
}
note(
  'N08 draft.15: CustomerResource gains rejectionReason; GET /admin/onboarding/{id} loses its list query parameters; approve loses the If-Match parameter (expectedVersion in the body is the only version carrier, as for reject and override-approve); profileImageAssetId limited to 64 characters, the consent version strings to 1 to 40 characters and the GSTIN of the profile patch to the same 15 capital letters or digits as the registration, so the database never refuses a value the contract accepted; refusal codes described for the queue, the three decisions and the customer profile',
);
// ---------------------------------------------------------------- draft.16: PIN assignments and Marketing drafts (D-0105, D-0106)
// Found while building them: (1) CustomerRegistrationProfile (the customer details of a draft) had no limits at all while the
// database has, so a long name or GSTIN sent in a draft would have been a 500; they now match self-registration; (2) the two PIN
// assignment operations and the three draft operations described none of their refusals.
{
  const P = S.CustomerRegistrationProfile.properties;
  must(
    P.fullName && P.mobile && P.alternateMobile && P.email && P.businessName && P.gstin && P.additionalInformation,
    'CustomerRegistrationProfile properties',
  );
  Object.assign(P.fullName, { minLength: 2, maxLength: 120 });
  P.mobile.pattern = S.CustomerRegistrationRequest.properties.mobile.pattern;
  P.alternateMobile.pattern = S.CustomerRegistrationRequest.properties.alternateMobile.pattern;
  P.email.maxLength = 254;
  Object.assign(P.businessName, { minLength: 2, maxLength: 150 });
  P.gstin.pattern = '^[0-9A-Z]{15}$';
  P.additionalInformation.maxLength = 1000;
  d.paths['/admin/onboarding/drafts'].post.description +=
    ' Super Admin, General Manager, or Marketing (Marketing only in a PIN code assigned to them: 403 SCOPE_DENIED). Creates a customer account in status DRAFT with no password and no session; the draft is never in the review queue and no consent is recorded (the customer gives it through the hand-off). The mobile number and email address are reserved from this save: 409 DRAFT_DETAILS_IN_USE when either belongs to another account or draft (the answer does not say which). address.pinCodeId and marketingPinCodeId must name the same place (422 PIN_MISMATCH) and the place must be served (422 PIN_NOT_SERVICEABLE). Returns 201; the ETag is the version to send back in If-Match.';
  d.paths['/admin/onboarding/drafts'].get.description +=
    ' Oldest first. Marketing sees only the drafts they created in a PIN code assigned to them; Super Admin, General Manager and Assistant Manager see all drafts. A record leaves this list when the customer submits it.';
  d.paths['/admin/onboarding/drafts/{id}'].patch.description +=
    ' The body is the same as for create and replaces the draft data; a date or field left out is not special (all of this body is required). If-Match is required (428, or 412 VERSION_MISMATCH). Only while the account is still DRAFT: 409 DRAFT_NOT_EDITABLE once the customer has submitted (Marketing is refused earlier, 403 CONDITION_FAILED). Marketing may change only their own drafts and only to a PIN code assigned to them (403 SCOPE_DENIED). Sending the same data again changes nothing: no new version and no audit event. A mobile number or email address that belongs to another account is 409 DRAFT_DETAILS_IN_USE. A draft that does not exist is 404 for Super Admin and General Manager and 403 SCOPE_DENIED for Marketing.';
  d.paths['/admin/marketing-pin-assignments'].post.description +=
    ' Super Admin only. One assignment per Marketing user: a second one is 409 PIN_ASSIGNMENT_EXISTS (change the existing one). The user must be an ACTIVE Marketing user and every PIN code an ACTIVE place of type PIN_CODE (422 with a fixed code: MARKETING_USER_NOT_ELIGIBLE, PIN_NOT_FOUND_OR_INACTIVE, PIN_LIST_NOT_VALID, PIN_LIST_HAS_DUPLICATES, EFFECTIVE_FROM_NOT_VALID, EFFECTIVE_TO_NOT_VALID, EFFECTIVE_TO_NOT_AFTER_FROM). effectiveFrom defaults to now; no effectiveTo means no end. The result carries id, status (SCHEDULED, ACTIVE or ENDED), version (also the ETag) and the assignment fields. There is no operation to revoke an assignment: access ends by sending an effectiveTo that is not in the future (D-0105). GET on this path lists them (D-0237).';
  d.paths['/admin/marketing-pin-assignments/{id}'].patch.description +=
    " Super Admin only. If-Match is required (428, or 412 VERSION_MISMATCH). marketingUserId must equal the stored one (422 MARKETING_USER_CANNOT_CHANGE); a date left out keeps its stored value; effectiveTo null removes the end date (D-0237). The change takes effect on the Marketing user's next request, without a new sign-in. Sending the same data again changes nothing: no new version and no audit event.";
}
note(
  'N09 draft.16: CustomerRegistrationProfile (the customer details of a Marketing draft) gets the limits self-registration already has (name 2 to 120, business name 2 to 150, mobile numbers as in registration, email at most 254, GSTIN 15 capitals or digits, additional information at most 1000), so the database never refuses a value the contract accepted; refusals, scope, versioning and the DRAFT rules described for POST/GET/PATCH /admin/onboarding/drafts and POST/PATCH /admin/marketing-pin-assignments',
);
// ---------------------------------------------------------------- draft.17: the Marketing hand-off (D-0107)
// The five customer-side operations and the three staff ones described almost nothing of how they behave. This records what was built
// (every figure marked "proposed" is mine, not the owner's) and the one gap the contract still has: a draft has no language.
{
  const D = (path, method) => d.paths[path][method];
  D('/admin/onboarding/drafts/{id}', 'patch').description +=
    ' While a hand-off link is waiting or a hand-off session is open the draft cannot be changed by staff: 409 HANDOFF_ISSUED (revoke the hand-off first). The customer changes their own data through PATCH /handoff/draft.';
  D('/admin/onboarding/drafts/{id}/handoff', 'post').description +=
    ' Super Admin, General Manager, or Marketing (only their own draft in a PIN code assigned to them: 403 SCOPE_DENIED). Only for a draft the customer has not submitted (409 DRAFT_NOT_EDITABLE). Answers 202 with a link and the same text for a QR code; the link carries a 256-bit single-use token that is shown ONCE, stored only as a hash, and never returned again, so this answer is not replayed and Idempotency-Key is accepted but unused: a second request while a link is waiting or a session is open is 409 HANDOFF_ACTIVE (revoke first). expiresInMinutes is 5 to 1440 (422 otherwise); proposed default 60. A link that expired or was revoked can be replaced. From now until the customer submits or the hand-off is revoked, staff cannot change the draft. The link points at the public web address of the platform (PUBLIC_WEB_BASE_URL) and is opened in the customer’s own installed app.';
  D('/admin/onboarding/drafts/{id}/handoff', 'get').description +=
    ' State only: NOT_ISSUED, ACTIVE (link waiting), REDEEMED (session open), EXPIRED, REVOKED or SUBMITTED. Super Admin, General Manager and Assistant Manager see any draft; Marketing only their own in a PIN code assigned to them. A draft that does not exist is 404 (403 SCOPE_DENIED for Marketing).';
  D('/admin/onboarding/drafts/{id}/handoff/revoke', 'post').description +=
    ' Same people as issuing. Ends a waiting link or an open session at once and clears its secrets; the reason is kept in the audit event. 409 HANDOFF_NOT_ACTIVE when nothing is waiting or open. The draft can be changed by staff again and a new link can be issued. The draft itself is not removed.';
  D('/handoff/redeem', 'post').description +=
    ' Every link that cannot be used (never issued, already used, expired, revoked, replaced, or the draft is no longer a draft) answers the same 410 HANDOFF_LINK_INVALID, so the answer does not say which; 404 is not used. The link is single use: two requests at the same moment cannot both succeed. The session token returned is a bearer token for ONE draft and only for the four /handoff routes below (any other route is 403); it lasts 60 minutes (proposed). When the draft’s email address is not yet confirmed, an email with a confirmation link is queued for it (written in English and Hindi together, because the draft has no language until the customer submits). Limit: 20 requests per hour per address (proposed).';
  D('/handoff/draft', 'get').description +=
    ' Only the customer’s own details; nothing staff-only (no owner, no approval data). 401 HANDOFF_SESSION_ENDED when the session has expired, was revoked or the hand-off was submitted.';
  D('/handoff/draft', 'patch').description +=
    ' Any of the listed fields; a field left out keeps its stored value (address is replaced as a whole). Same limits as the staff draft; the PIN code must be served (422 PIN_NOT_SERVICEABLE); a mobile number or email address that belongs to another account is 409 DRAFT_DETAILS_IN_USE. expectedVersion must be the current version (412 VERSION_MISMATCH). Changing the email address clears the confirmation and the old confirmation link, and queues a new link for the new address. Sending the same data again changes nothing.';
  D('/handoff/email/verify', 'post').description +=
    ' The token comes from the email queued by redeem or by a change of email address. A token that is wrong, used, expired, or for an address no longer on the draft is 410 HANDOFF_EMAIL_LINK_INVALID. There is no operation to send the email again; to get a new one the staff member revokes and issues a new link (a gap, D-0107).';
  D('/handoff/submit', 'post').description +=
    ' The customer’s own password (12 to 256 characters; 422 PASSWORD_REJECTED when too short, too common or built from their name, email or mobile number) is the first password the account has; staff never see or set one. 409 EMAIL_NOT_VERIFIED until the email address is confirmed; 412 VERSION_MISMATCH when the details changed. Records the consent (source MARKETING_HANDOFF), sets the account language from consent.language, and moves the account to PENDING_APPROVAL in one transaction. The session ends. Idempotency-Key is required; a repeat of a successful request is 401 HANDOFF_SESSION_ENDED (the account exists: the customer signs in). The staff member who prepared the draft cannot approve it. Limit: 10 requests per hour per address (proposed).';
}
note(
  'N10 draft.17: the eight hand-off operations describe the single-use link (shown once, stored hashed), the 60-minute session, the uniform 410, the draft lock for staff (409 HANDOFF_ISSUED on PATCH /admin/onboarding/drafts/{id}), the email confirmation link (queued by redeem and by an email change; no resend operation), the submit rules and the proposed limits',
);
// ---------------------------------------------------------------- draft.18: abandoned drafts are removed after 30 days (D-0108)
d.paths['/admin/onboarding/drafts'].post.description +=
  ' A draft that is not submitted is deleted for good 30 days after it was made (owner 2026-12-09, a setting), with its address and hand-off; one with a link waiting or a session open is kept until that ends. The customer’s mobile number and email address can then be used again.';
note(
  'N11 draft.18: POST /admin/onboarding/drafts says that an unsubmitted draft is deleted 30 days after it was made (owner 2026-12-09 12:42 IST)',
);
// D-0260: the further dimensions of the sales reports (PRD 16.4).
const salesRow = d.components.schemas.SalesReportResource?.properties?.breakdown?.items;
must(salesRow?.properties?.dimension, 'sales breakdown row missing');
salesRow.properties.dimension.enum = [
  'CUSTOMER_TYPE',
  'PIN_CODE',
  'PRODUCT',
  'VARIANT',
  'CATEGORY',
  'PRICING_CLASS',
  'CUSTOMER',
  'DISTRICT',
  'TALUKA',
  'MARKETING_MEMBER',
  'MANAGER',
];
salesRow.properties.key.description =
  'The name shown. Empty when there is none (for example a self-registered customer has no Marketing member).';
salesRow.properties.id = {
  type: 'string',
  description: 'Tells two rows with the same name apart. OTHERS is the sum of the rows past 500.',
};
note('N55 draft.66: sales report breakdown by product, category, customer, District, Taluka, Marketing member and manager (D-0260)');
// D-0261: files on support tickets (PRD 18.1, 18.2).
const ticketRes = d.components.schemas.TicketResource;
must(ticketRes?.properties, 'ticket resource missing');
ticketRes.properties.attachmentAssetIds = {
  type: 'array',
  maxItems: 5,
  items: { type: 'string' },
  description: 'Files added when the ticket was opened.',
};
for (const name of ['TicketCreateRequest', 'TicketMessageRequest']) {
  const list = d.components.schemas[name]?.properties?.attachmentAssetIds;
  must(list, name + ' attachments missing');
  list.maxItems = 5;
  list.description = 'Ids of files the caller uploaded with purpose TICKET_ATTACHMENT and completed.';
}
const fileRead = d.paths['/assets/{id}/content']?.get;
must(fileRead?.responses?.['200']?.content?.['image/jpeg'], 'file read operation missing');
fileRead.responses['200'].content['application/pdf'] = fileRead.responses['200'].content['image/jpeg'];
fileRead.description +=
  ' A file on a support ticket (PDF or picture) is also served: to the customer whose own ticket holds it, to Super Admin, General Manager and Assistant Manager, and to Marketing for a ticket it opened. A PDF is sent as a download.';
note('N56 draft.67: ticket attachments (D-0261); GET /assets/{id}/content also serves them, a PDF as a download');
// ---------------------------------------------------------------- draft.98: same-day cut-off time (PRD 3.2; D-0320)
S.AppContactResource.properties.pickup.properties.sameDayCutoff = {
  type: 'string',
  pattern: '^([01][0-9]|2[0-3]):[0-5][0-9]$',
  description: 'India time. An order placed after this time is not ready the same day. Absent until the Super Admin gives one.',
};
d.paths['/admin/settings/{key}'].patch.description +=
  ' PICKUP_HOURS also takes an optional sameDayCutoff: "HH:MM" before closes, or null for none.';
note('N89 draft.98: optional same-day cut-off time on PICKUP_HOURS and GET /contact (D-0320)');
// ---------------------------------------------------------------- draft.103: variant attributes in Hindi (owner, 2026-12-23; D-0333)
const attributesHi = {
  type: 'object',
  description: 'The Hindi name and value of each attribute, under the same keys as attributes. Both languages are required.',
  additionalProperties: {
    type: 'object',
    required: ['name', 'value'],
    properties: { name: { type: 'string', minLength: 1, maxLength: 40 }, value: { type: 'string', minLength: 1, maxLength: 100 } },
    additionalProperties: false,
  },
};
let variantShapes = 0;
(function addHindi(n) {
  if (Array.isArray(n)) return n.forEach(addHindi);
  if (!n || typeof n !== 'object') return;
  if (n.properties?.attributes && n.properties.isActive) {
    n.properties.attributesHi = structuredClone(attributesHi);
    variantShapes++;
    return;
  }
  Object.values(n).forEach(addHindi);
})(d);
must(variantShapes >= 2, 'expected the variant request and resource, got ' + variantShapes);
note('N94 draft.103: attributesHi on product variants (D-0333)');
// ---------------------------------------------------------------- draft.104: checkout key, reconciliation and refunds (D-0334)
Object.assign(S.PaymentResource.properties, {
  orderNumber: { type: 'string', description: 'Staff reconciliation list only.' },
  refundRequired: { type: 'boolean', description: 'Money that has nothing to pay for and should be returned.' },
  refundedPaise: { type: 'integer', minimum: 0, description: 'Refunds the provider has confirmed.' },
  checkoutKeyId: {
    type: 'string',
    description: "The provider's public key id for its checkout. Sent only to the paying customer while the payment can still be made.",
  },
});
d.paths['/admin/inventory/exceptions/{id}/resolve'].post.description =
  'Only ADJUST_AND_FULFIL is offered (PRD 11.3, owner amendment D-0177): add the stock first. Other values answer 409 RESOLUTION_NOT_OFFERED.';
note('N95 draft.104: PaymentResource gains orderNumber, refundRequired, refundedPaise, checkoutKeyId; exception resolve limited (D-0334)');
// ---------------------------------------------------------------- draft.105: the price hash a payment quotes (D-0334)
S.OrderResource.properties.priceHash = {
  type: 'string',
  description: 'Present while the order waits for payment: sent back as quoteHash when paying.',
};
note('N96 draft.105: Order.priceHash (D-0334)');
// ---------------------------------------------------------------- draft.106: GST invoices (PRD 10.6, 10.7; D-0335)
{
  S.InvoiceResource.properties.kind = { type: 'string', enum: ['TAX_INVOICE', 'BILL_OF_SUPPLY', 'INVOICE'] };
  S.InvoiceResource.properties.orderNumber = { type: 'string' };
  S.OrderResource.properties.invoiceId = { type: 'string' };
  S.OrderResource.properties.invoiceNumber = { type: 'string' };
  const language = { name: 'language', in: 'query', required: false, schema: { type: 'string', enum: ['en', 'hi'] } };
  for (const path of ['/invoices/{id}', '/invoices/{id}/download']) d.paths[path].get.parameters.push(language);
}
note('N97 draft.106: invoices carry kind and order number; new get_admin_orders_id_invoice; language on invoice reads (D-0335)');
// draft.107: cash collected by the Marketing team (D-0336)
{
  const S = d.components.schemas;
  for (const value of ['CASH_PENDING_APPROVAL', 'CASH_DISPUTED', 'CASH_REVERSED'])
    if (!S.OrderPaymentStatus.enum.includes(value)) S.OrderPaymentStatus.enum.push(value);
  S.OrderPaymentStatus.description +=
    ' CASH_PENDING_APPROVAL: collected cash is confirmed and waits for the approver. CASH_DISPUTED: the entry is in dispute. CASH_REVERSED: an approved entry was taken back.';
  Object.assign(S.CashCollectionResource.properties, {
    disputeReason: { type: 'string' },
    reversalReason: { type: 'string' },
    note: { type: 'string' },
    location: JSON.parse(JSON.stringify(S.CashCollectionRequest.properties.location)),
    evidenceAssetIds: { type: 'array', items: { type: 'string' } },
    correctedBy: { $ref: '#/components/schemas/ActorResource' },
  });
  S.InvoiceResource.properties.cancelledAt = { type: 'string', format: 'date-time' };
  if (!S.BookEntryResource.properties.entryType.enum.includes('CASH_REVERSAL'))
    S.BookEntryResource.properties.entryType.enum.push('CASH_REVERSAL');
  for (const path of ['/assets/upload-intents', '/admin/assets/upload-intents']) {
    const body = d.paths[path].post.requestBody.content['application/json'].schema;
    const target = body.$ref ? S[body.$ref.split('/').pop()] : body;
    if (!target.properties.purpose.enum.includes('CASH_EVIDENCE')) target.properties.purpose.enum.push('CASH_EVIDENCE');
  }
  d.paths['/admin/cash-collections'].post.description =
    'Super Admin: counter cash for an approved, unpaid order (orderId; 409 COUNTER_CASH_OFF while switched off). Marketing: cash collected against an issued invoice (invoiceId required) for a customer they onboarded in an assigned PIN. The amount is the order total. The customer then confirms it in the app; Marketing cash then waits for approval.';
  d.paths['/admin/cash-collections/{id}/approve'].post.description =
    'General Manager or Super Admin, never the collector or the corrector. PENDING_APPROVAL only; the amount cannot be changed. The order is then paid and its stock taken. 412 on a stale version.';
  d.paths['/admin/cash-collections/{id}/reject'].post.description =
    'Rejects an entry waiting for approval or in dispute, with a reason; the order waits for payment again. 409 CASH_STATUS_NOT_ALLOWED.';
  d.paths['/admin/cash-collections/{id}/reverse'].post.description +=
    ' APPROVED only. An order not yet handed over is put on hold; stock already taken is not put back.';
}
note('N98 draft.107: Marketing cash: post_admin_orders_id_invoice, cash statuses and fields, CASH_EVIDENCE uploads (D-0336)');
// draft.108: cash receipt numbering and approver assignment (PRD 13.3; D-0340)
{
  const request = d.components.schemas.CashCollectionRequest;
  request.required = request.required.filter((name) => name !== 'receiptReference');
  request.properties.receiptReference.description =
    'The number from the receipt book. Required while receipts are numbered by hand (the default); left out while the system numbers them (409 RECEIPT_NUMBER_AUTOMATIC if given).';
  d.paths['/admin/settings/{key}'].patch.description +=
    ' CASH_POLICY (Super Admin or General Manager): { receiptNumbering: BOOK or AUTO, prefix: up to 8 of A-Z 0-9 -, required for AUTO, approvers: ANY, SUPER_ADMIN or GENERAL_MANAGER }. Approving or rejecting collected cash by a role not named answers 403 NOT_ASSIGNED_APPROVER.';
}
note('N99 draft.108: CASH_POLICY setting; receiptReference optional while receipts are numbered automatically (D-0340)');
// draft.109: sales reports carry invoiced and collected values; refunds are no longer always zero (PRD 16.4; D-0344)
S.SalesReportResource.properties.refundPaise.description = 'Refunded so far on the orders counted.';
S.SalesReportResource.properties.invoicedPaise = {
  type: 'integer',
  description: 'Total of the invoices, not cancelled, of the orders counted.',
};
S.SalesReportResource.properties.collectedPaise = {
  type: 'integer',
  description: 'Received so far for the orders counted, less cash receipts reversed. Refunds are not taken off.',
};
note('N100 draft.109: SalesReportResource.invoicedPaise and collectedPaise; refundPaise is real (D-0344)');
// ---------------------------------------------------------------- draft.110: the Razorpay clearing statement (PRD 14.1, 14.2; D-0345)
{
  const push = (list, ...values) => values.forEach((v) => list.includes(v) || list.push(v));
  push(S.BookAccountResource.properties.kind.enum, 'GATEWAY');
  push(S.BookEntryResource.properties.entryType.enum, 'ONLINE_PAYMENT', 'ONLINE_REFUND', 'GATEWAY_FEE');
  d.paths['/admin/books'].get.summary = "The business's cash, bank, expense, supplier and Razorpay clearing statements";
  d.paths['/admin/books'].get.description =
    'Super Admin only. All statements in one page, each with its balance. The cash and Razorpay statements are made on first use.';
  d.paths['/admin/books/{id}/statement'].get.description +=
    ' The Razorpay statement (GATEWAY) includes online payments (debit), refunds and the fee kept from each payment (credit); a payout to the bank is entered by hand as a credit.';
}
note('N101 draft.110: the Razorpay clearing statement, with gateway fees as their own lines (D-0345)');
// ---------------------------------------------------------------- draft.111: a billing address at checkout (PRD 12.1; D-0347)
{
  const text = (minLength, maxLength) => ({ type: 'string', minLength, maxLength });
  S.BillingAddress = {
    type: 'object',
    required: ['addressLine1', 'city', 'state', 'pinCode'],
    properties: {
      addressLine1: text(3, 200),
      addressLine2: text(0, 200),
      city: text(2, 80),
      state: text(2, 60),
      pinCode: { type: 'string', pattern: '^[1-9][0-9]{5}$' },
    },
    additionalProperties: false,
  };
  S.OrderQuoteRequest.properties.billingAddress = {
    ...ref('BillingAddress'),
    description:
      'Optional. Where the invoice is made out to, when not the registered address. Changes no price, tax or pickup. 422 BILLING_ADDRESS_NOT_VALID.',
  };
  S.OrderResource.properties.billingAddress = ref('BillingAddress');
  // draft.21 said a billing address was refused; it no longer is
  const quote = d.paths['/orders/quote'].post;
  quote.description = quote.description.replace(
    'billingAddress is not supported in this release step: the registered address is used and a billingAddress is refused with 422 BILLING_ADDRESS_NOT_SUPPORTED.',
    'A billingAddress is kept with the order and the invoice is made out to it; without one the registered address is used.',
  );
  must(!quote.description.includes('NOT_SUPPORTED'), 'the old billing address sentence is gone');
}
note('N102 draft.111: OrderQuoteRequest and OrderResource gain an optional billingAddress (D-0347)');
// ---------------------------------------------------------------- draft.112: the owner named the domain (2026-12-23; D-0349)
d.info.description = d.info.description.replace(
  'Actual domain is a placeholder and must be configured by the owner.',
  'The domain is kunalpoultryfarms.in (owner 2026-12-23).',
);
d.servers[0].description = 'Production. A staging or local server overrides the apiHost variable.';
d.servers[0].variables.apiHost = { default: 'kunalpoultryfarms.in', description: 'The host that serves /api/v1.' };
note('N103 draft.112: the server host is kunalpoultryfarms.in instead of the reserved placeholder (D-0349)');
// ---------------------------------------------------------------- draft.113: what the server already sends (D-0350)
// Found by checking every response of the API test suite against this contract.
{
  const link = d.components.schemas.NotificationResource.properties.actionUrl;
  link.pattern += '|^/portal/(orders|tickets|grievances)/[A-Za-z0-9_-]{1,64}$|^/portal/inventory$';
  link.description +=
    ' Staff notices point into the management portal instead: /portal/orders/{id}, /portal/tickets/{id}, /portal/grievances/{id} or /portal/inventory.';
  d.components.schemas.PaymentResource.properties.version = {
    type: 'integer',
    description: 'Sent back as expectedVersion when staff ask the gateway again.',
  };
  Object.assign(d.components.schemas.TicketResource.properties, {
    customerName: { type: 'string', description: "The customer's full name. Sent only to staff (the staff ticket list and detail)." },
    customerBusinessName: {
      type: 'string',
      description: "The customer's business name. Sent only to staff (the staff ticket list and detail).",
    },
  });
  const stale = d.paths['/admin/cash-collections/{id}/reject'].post.responses['412'];
  d.paths['/admin/inventory/location'].put.responses['412'] = { ...stale, description: 'The record changed since it was read.' };
  d.paths['/admin/orders/{id}/collection-date'].put.responses['412'] = { ...stale, description: 'The order changed since it was read.' };
}
note('N104 draft.113: staff notice links, PaymentResource.version, staff names on tickets, two 412 answers (D-0350)');
// ---------------------------------------------------------------- draft.114: GST credit notes (PRD 10.7, 13.4; D-0353)
{
  const S = d.components.schemas;
  S.CreditNoteResource = {
    type: 'object',
    required: [
      'id',
      'creditNoteNumber',
      'invoiceId',
      'invoiceNumber',
      'orderId',
      'refundId',
      'taxablePaise',
      'gstIncludedPaise',
      'totalPaise',
      'currency',
      'issuedAt',
    ],
    properties: {
      id: { type: 'string' },
      creditNoteNumber: { type: 'string', maxLength: 16 },
      invoiceId: { type: 'string' },
      invoiceNumber: { type: 'string' },
      orderId: { type: 'string' },
      refundId: { type: 'string' },
      taxablePaise: { type: 'integer', minimum: 0 },
      gstIncludedPaise: { type: 'integer', minimum: 0 },
      totalPaise: { type: 'integer', minimum: 1 },
      currency: { type: 'string', enum: ['INR'] },
      issuedAt: { type: 'string', format: 'date-time' },
    },
    additionalProperties: false,
  };
  S.CreditNoteResourceEnvelope = JSON.parse(
    JSON.stringify(S.InvoiceResourceEnvelope).replaceAll('#/components/schemas/InvoiceResource', '#/components/schemas/CreditNoteResource'),
  );
  S.InvoiceResource.properties.creditNotes = { type: 'array', items: { $ref: '#/components/schemas/CreditNoteResource' } };
  Object.assign(S.RefundResource.properties, {
    invoiceNumber: { type: 'string', description: 'In the refund list: the invoice of the order, when it has one in force.' },
    creditNoteId: { type: 'string' },
    creditNoteNumber: { type: 'string' },
    creditNoteDue: {
      type: 'boolean',
      description: 'In the refund list: the money that paid an invoiced order has been returned and no credit note has been issued.',
    },
  });
}
note('N105 draft.114: GST credit notes: three operations, Invoice.creditNotes, Refund credit note fields (D-0353)');
// ---------------------------------------------------------------- draft.115: closing an account that has records (D-0355)
{
  const op = d.paths['/admin/customers/{id}/delete'].post;
  const note115 =
    ' With keepRecords true, an account that has orders, tickets, complaints or payments is closed instead: sign-in, contact details, devices and preferences are erased and the records stay. 409 CUSTOMER_HAS_OPEN_ITEMS while an order, ticket, complaint, refund, cash entry or statement balance is open.';
  if (!op.description.includes('keepRecords')) op.description += note115;
  const answer = op.responses['200'].content['application/json'].schema;
  const data = answer.$ref ? d.components.schemas[answer.$ref.split('/').pop()].properties.data : answer.properties.data;
  const target = data.$ref ? d.components.schemas[data.$ref.split('/').pop()] : data;
  target.properties.recordsKept = { type: 'boolean', description: 'Present when the account was closed and its records kept.' };
}
note('N106 draft.115: customer deletion can keep records (D-0355)');
// owner decision 2026-12-07 (D-0041): SMS notifications dropped entirely
let smsRemoved = 0;
(function strip(n) {
  if (Array.isArray(n)) return n.forEach(strip);
  if (n && typeof n === 'object') {
    if (Array.isArray(n.enum) && n.enum.includes('SMS')) {
      n.enum = n.enum.filter((x) => x !== 'SMS');
      smsRemoved++;
    }
    for (const v of Object.values(n)) strip(v);
  }
})(d);
must(smsRemoved >= 4, 'expected to strip SMS from at least 4 enums, got ' + smsRemoved);
note(`N01 SMS removed from ${smsRemoved} enums (owner decision D-0041); channels are IN_APP, PUSH, EMAIL`);
// the v1.0 supersession banner (first paragraph) does not belong in v1.1
d.info.description =
  (d.info.description || '').replace(/^\*\*SUPERSEDED BY v1\.1[\s\S]*?\n\n/, '') +
  '\n\n**v1.1.0-draft.115:** see docs/OPENAPI_V1.1_CHANGELOG.md. Draft: typed settings and x-field-policy are open items; per-role scope is carried in x-authz-* extensions.';
fs.writeFileSync(OUT, stringify(d, { lineWidth: 0 }));
fs.writeFileSync('docs/OPENAPI_V1.1_MIGRATION_LOG.txt', log.join('\n') + `\nadded operations: ${added.length}\n` + added.join('\n') + '\n');
console.log(`wrote ${OUT}; added ${added.length} operations`);
