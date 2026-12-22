// The database rights of the running application (Blueprint 5.3.12; SEC-039): it may add to the evidence collections but never
// change or remove what is in them, whatever its code does. Everything else it reads and writes; it creates no collections or
// indexes (the migrate step does that with a separate, stronger account).
import { COLLECTION_SPECS } from './indexes.js';

export const APP_ROLE = 'kpfApp';
export const APPEND_ONLY = Object.freeze([
  'auditEvents',
  'consentRecords',
  'ledgerEntries',
  'bookEntries',
  'inventoryMovements',
  'paymentEvents',
  'ticketMessages',
  'priceHistory',
  'catalogueVersions',
  'cmsVersions',
]);

export function appRolePrivileges(dbName, specs = COLLECTION_SPECS) {
  return [
    // the backup script lists the collections before copying them
    { resource: { db: dbName, collection: '' }, actions: ['listCollections'] },
    ...specs.map(({ name }) => ({
      resource: { db: dbName, collection: name },
      actions: APPEND_ONLY.includes(name) ? ['find', 'insert'] : ['find', 'insert', 'update', 'remove'],
    })),
  ];
}

/** Creates the role, or brings it up to date after an update added collections. Needs an account that may manage roles. */
export async function ensureAppRole(db) {
  const privileges = appRolePrivileges(db.databaseName);
  const found = await db.command({ rolesInfo: APP_ROLE });
  await db.command({ [found.roles.length ? 'updateRole' : 'createRole']: APP_ROLE, privileges, roles: [] });
  return found.roles.length ? 'updated' : 'created';
}

/** The same rights as the Atlas command line takes them (Atlas does not let roles be made from a database connection). */
export function atlasCommand(dbName) {
  const names = { find: 'FIND', insert: 'INSERT', update: 'UPDATE', remove: 'REMOVE', listCollections: 'LIST_COLLECTIONS' };
  const list = appRolePrivileges(dbName).flatMap(({ resource, actions }) =>
    actions.map((a) => `${names[a]}@${resource.db}${resource.collection ? `.${resource.collection}` : ''}`),
  );
  return `atlas customDbRoles create ${APP_ROLE} --privilege ${list.join(',')}`;
}
