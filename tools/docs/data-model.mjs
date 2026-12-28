// Writes docs/handover/DATA_MODEL.md from the collection definitions the database is really set up with (PRD 24.3), so the document
// cannot drift from the code. Run: npm run docs:data-model. tools/tests/data-model-doc.test.mjs fails when it is out of date.
import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { COLLECTION_SPECS } from '../../apps/api/src/db/indexes.js';

export const OUTPUT = new URL('../../docs/handover/DATA_MODEL.md', import.meta.url);

const GROUPS = [
  ['People, sign-in and permissions', {
    users: 'Every account, customer and staff: e-mail, mobile, password hash, management role, status.',
    customerProfiles: 'Business details, customer types, pricing class and approval state of a customer.',
    customerAddresses: 'Delivery-area addresses of a customer, tied to the served PIN list.',
    consentRecords: 'Which privacy notice and terms a person accepted, and when.',
    userPermissionOverrides: 'Actions the Super Admin has taken away from one staff member.',
    authSessions: 'Signed-in sessions (token hashes only).',
    emailVerificationTokens: 'E-mail verification links (hashes only).',
    passwordResetTokens: 'Password reset links (hashes only).',
    mfaFactors: 'Authenticator secrets of management accounts, encrypted.',
    mfaRecoveryCodes: 'One-time recovery codes (hashes only).',
    mfaChallenges: 'A sign-in waiting for its authenticator code.',
    activationClaims: 'One-time, expiring claims to activate a management account.',
    onboardingHandoffs: 'Hand-over of a staff-started registration to the customer’s own phone.',
    marketingPinAssignments: 'Which PIN codes a Marketing user covers.',
    devices: 'Phones registered for push notifications (not used until push is built).',
  }],
  ['Places, catalogue and prices', {
    geoNodes: 'State, district, taluka, village or city and PIN code list.',
    unitsOfMeasure: 'Units and their conversion factors.',
    categories: 'Product categories, with any change waiting to be published.',
    products: 'Products and variants, with any change waiting to be published.',
    catalogueVersions: 'Every published version of a category or product, for restoring.',
    pricingClasses: 'Named pricing classes.',
    priceRules: 'Price for product, customer type, PIN, class and quantity slabs, with its period.',
    priceHistory: 'What changed in a price rule, by whom and why.',
    priceClassDefaults: 'Which pricing class applies by default to a PIN and customer type.',
  }],
  ['Stock', {
    inventoryLocations: 'The stock location (one in Release 1).',
    inventoryBalances: 'Stock on hand per product and variant, in millionths of a unit.',
    inventoryMovements: 'Every change of stock. Rows are only ever added.',
    stockAdjustments: 'Corrections waiting for or given approval.',
    stockCounts: 'Physical stock counts and their reconciliation.',
  }],
  ['Cart, orders, money and offers', {
    carts: 'A customer’s current cart.',
    orderQuotes: 'A priced offer of a cart, valid for a short time.',
    orders: 'Orders with their frozen prices and status history.',
    counters: 'Running numbers (order and reference numbers).',
    payments: 'Online payment attempts and what the provider reported for each.',
    refunds: 'Money sent back through the provider, and whether it went through.',
    invoices: 'Issued invoices, as printed. Written once, never changed.',
    creditNotes: 'GST credit notes against issued invoices, one per refund. Written once, never changed.',
    paymentEvents: 'Provider notifications already processed, so none is applied twice.',
    cashCollectionRequests: 'Cash received against an order, the customer answer to it, and the bank transaction number.',
    ledgerAccounts: 'One statement for each customer delivery address.',
    bookAccounts: "The business's cash, bank, expense, supplier and Razorpay clearing statements.",
    bookEntries: 'Entries on those statements. Only added, never changed.',
    ledgerEntries: 'Append-only statement entries: opening balance, sale, money received and correction. The balance is worked out from them.',
    bankNumberReservations: 'Keeps a bank transaction number from being used twice.',
    stockExceptions: 'A paid order for which stock ran short.',
    coupons: 'Offers and their rules.',
    couponAssignments: 'Which customer was given which coupon.',
    couponRedemptions: 'Use of a coupon on an order.',
    couponUsage: 'How often a customer has used a coupon.',
  }],
  ['Support and privacy', {
    tickets: 'Support requests.',
    ticketMessages: 'The conversation on a ticket.',
    grievances: 'Formal complaints with their statutory dates.',
    privacyRequests: 'Requests about personal data, including account deletion.',
  }],
  ['Content, settings and messages', {
    cmsDocuments: 'Editable pages (terms, privacy notice and others), current draft.',
    cmsVersions: 'Published versions of those pages.',
    advertisements: 'Banners in the customer app.',
    settings: 'Business settings saved in the portal.',
    dashboardPreferences: 'Which dashboard figures a user chose.',
    favourites: 'A customer’s favourite products.',
    notifications: 'In-app notices.',
    notificationTemplates: 'Message wording per event, channel and language.',
    notificationConfig: 'Which channels are on and who receives each event.',
    emailOutbox: 'E-mail waiting to be sent; removed after sending and a short period.',
    pushOutbox: 'Push messages waiting to be sent; removed two days after they were queued.',
  }],
  ['Files, jobs and protection', {
    fileAssets: 'Uploaded files: owner, purpose, type, checksum, scan result.',
    importJobs: 'CSV imports, their check result and state.',
    exportJobs: 'Reports being prepared and ready for download.',
    auditEvents: 'Who did what, when. Rows are only ever added.',
    idempotencyRecords: 'Lets a repeated request be answered without doing it twice.',
    rateLimitCounters: 'Request counts that limit abuse.',
  }],
];

const typeOf = (rule = {}) => {
  if (rule.enum) return rule.enum.map((v) => (v === null ? 'null' : `\`${v}\``)).join(', ');
  if (rule.oneOf || rule.anyOf) return (rule.oneOf ?? rule.anyOf).map(typeOf).join(' or ');
  const bson = [rule.bsonType ?? rule.type ?? 'any'].flat().join(' or ');
  return rule.items ? `${bson} of ${typeOf(rule.items)}` : bson;
};

function indexLine({ key, options = {} }) {
  const keys = Object.entries(key).map(([field, order]) => `${field}${order === -1 ? ' (newest first)' : ''}`);
  const notes = [];
  if (options.unique) notes.push('unique');
  if (options.partialFilterExpression || options.sparse) notes.push('only rows that have the value');
  if (options.expireAfterSeconds !== undefined) notes.push(`rows removed ${options.expireAfterSeconds} s after this time`);
  return `- \`${options.name ?? keys.join('_')}\`: ${keys.join(', ')}${notes.length ? ` — ${notes.join('; ')}` : ''}`;
}

export function render(specs = COLLECTION_SPECS) {
  const byName = new Map(specs.map((s) => [s.name, s]));
  const described = new Set(GROUPS.flatMap(([, members]) => Object.keys(members)));
  const missing = [...byName.keys()].filter((n) => !described.has(n));
  const gone = [...described].filter((n) => !byName.has(n));
  if (missing.length || gone.length) throw new Error(`describe: ${missing.join(', ') || 'none'}; remove: ${gone.join(', ') || 'none'}`);
  const out = [
    '# Data model',
    '',
    'Generated from the code by `npm run docs:data-model`. Do not edit by hand.',
    '',
    'MongoDB replica set. Every collection has a validator (strict) and the indexes listed. `npm run db:ensure` (the `migrate` step of',
    'the deployment) creates or updates both and never deletes data. Money is in paise (whole numbers). Times are stored in UTC.',
    `${specs.length} collections.`,
    '',
    'Links between collections are by identifier; the database does not enforce them, the API does.',
  ];
  for (const [title, members] of GROUPS) {
    out.push('', `## ${title}`);
    for (const [name, about] of Object.entries(members)) {
      const spec = byName.get(name);
      const schema = spec.validator.$jsonSchema ?? spec.validator;
      const required = new Set(schema.required ?? []);
      out.push('', `### ${name}`, '', about, '', '| Field | Type | Required |', '|---|---|---|');
      for (const [field, rule] of Object.entries(schema.properties ?? {}))
        out.push(`| ${field} | ${typeOf(rule).replaceAll('|', '/')} | ${required.has(field) ? 'yes' : ''} |`);
      if (spec.indexes.length) out.push('', 'Indexes:', '', ...spec.indexes.map(indexLine));
    }
  }
  return `${out.join('\n')}\n`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await writeFile(OUTPUT, render());
