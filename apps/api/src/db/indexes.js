import { idempotencySpec } from './idempotency.js';
import { auditSpec } from './audit.js';
import { usersSpec } from './users.js';
import { AUTH_SPECS } from './auth-collections.js';
import { fileAssetsSpec } from './assets.js';
import { CUSTOMER_SPECS } from './customers.js';
import { CATALOGUE_SPECS } from './catalogue.js';
import { AD_SPECS } from './ads.js';
import { CMS_SPECS } from './cms.js';
import { DASHBOARD_SPECS } from './dashboard.js';
import { NOTIFICATION_CONFIG_SPECS } from './notification-config.js';
import { IMPORT_SPECS } from './imports.js';
import { SETTINGS_SPECS } from './settings.js';
import { NOTIFICATION_SPECS } from './notifications.js';
import { EXPORT_SPECS } from './exports.js';
import { LEDGER_SPECS } from './ledgers.js';
import { BOOK_SPECS } from './books.js';
import { COUPON_SPECS } from './coupons.js';
import { devicesSpec } from './devices.js';
import { favouritesSpec } from './favourites.js';
import { grievancesSpec } from './grievances.js';
import { privacyRequestsSpec } from './privacy-requests.js';
import { TICKET_SPECS } from './tickets.js';
import { PAYMENT_SPECS } from './payments.js';
import { creditNotesSpec, invoicesSpec } from './invoices.js';
import { ORDER_SPECS } from './orders.js';
import { INVENTORY_SPECS } from './inventory.js';
import { geoNodesSpec } from './geo.js';
import { userRestrictionsSpec } from './user-restrictions.js';
import { marketingPinAssignmentsSpec } from './marketing-pin-assignments.js';
import { onboardingHandoffsSpec } from './onboarding-handoffs.js';

// Each module owns its collection spec; later modules add theirs here. Explicit and repeatable:
// run it on purpose (npm run db:ensure), never implicitly at API start-up.
export const COLLECTION_SPECS = Object.freeze([
  idempotencySpec,
  auditSpec,
  usersSpec,
  userRestrictionsSpec,
  ...AUTH_SPECS,
  ...LEDGER_SPECS,
  ...BOOK_SPECS,
  fileAssetsSpec,
  geoNodesSpec,
  marketingPinAssignmentsSpec,
  onboardingHandoffsSpec,
  ...CUSTOMER_SPECS,
  ...CATALOGUE_SPECS,
  ...INVENTORY_SPECS,
  ...ORDER_SPECS,
  ...PAYMENT_SPECS,
  invoicesSpec,
  creditNotesSpec,
  ...COUPON_SPECS,
  ...AD_SPECS,
  ...CMS_SPECS,
  ...DASHBOARD_SPECS,
  ...SETTINGS_SPECS,
  ...NOTIFICATION_CONFIG_SPECS,
  ...IMPORT_SPECS,
  ...NOTIFICATION_SPECS,
  ...EXPORT_SPECS,
  favouritesSpec,
  devicesSpec,
  grievancesSpec,
  privacyRequestsSpec,
  ...TICKET_SPECS,
]);

export async function ensureCollections(db, specs = COLLECTION_SPECS) {
  const existing = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name));
  const done = [];
  for (const spec of specs) {
    const options = { validator: spec.validator, validationLevel: 'strict', validationAction: 'error' };
    if (existing.has(spec.name)) await db.command({ collMod: spec.name, ...options });
    else await db.createCollection(spec.name, options);
    // A collection that is only ever read and written by _id (a counter) has no secondary index; createIndexes refuses an empty list.
    if (spec.indexes.length > 0) await db.collection(spec.name).createIndexes(spec.indexes.map((i) => ({ key: i.key, ...i.options })));
    done.push(spec.name);
  }
  return done;
}
