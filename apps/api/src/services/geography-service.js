// The location master (PRD 8.1 to 8.3, D-0103): State, District, Taluka, Village/City and PIN code.
//
// WHAT THIS DOES
//  - Public pickers (State, then District, Taluka, Village/City, PIN code). A place is listed only while it AND every place above
//    it is active, so deactivating a district hides everything below it without changing the stored status of what is below (PRD 8.1:
//    each level has its own Active/Inactive status). Switching the district back on brings it all back: the deactivation is reversible.
//  - Registration asks `isServiceableAddress`: all five places exist, form one chain (each is a child of the one before) and are all
//    active. With an empty master that is always false, so registration is refused (422 PIN_NOT_SERVICEABLE).
//  - Admin list, create and update (Super Admin writes, see the authorisation policy). Level, code and parent never change.
//  - The import tool: `previewImport` makes a plan, `applyImport` writes it in batches.
//
// Deactivation is refused while orders are pending in the area (services/area-guard.js) and, for a Taluka or PIN code, switches off
// the customers who live only there (services/customer-status-service.js). The guard is applied to EVERY level, not only Taluka and PIN code:
// the PRD names only those two, but a district or village deactivation stops new orders in exactly the same way (D-0103).
import { ObjectId } from 'mongodb';
import { ApiError, geographyRules as rules } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { GEO_NODES } from '../db/geo.js';
import { runInTransaction } from '../db/transaction.js';
import { newVersioned, parseIfMatch, updateVersioned } from '../db/version.js';
import { parseLimit } from './session-service.js';

const HEX24 = /^[0-9a-f]{24}$/i;
const CURSOR_CODE = /^[A-Z0-9_-]{1,20}$/;
const ID_KEYS = Object.freeze(['stateId', 'districtId', 'talukaId', 'villageCityId', 'pinCodeId']);
const CREATE_CHUNK = 500; // one MongoDB transaction and one audit event per 500 new places
const LOOKUP_CHUNK = 1000;

/**
 * Stand-in for "are there pending orders in this area?" (PRD 8.3). THERE IS NO ORDERS MODULE YET, so it always says no. It is passed
 * in by name from the composition root so that the day the orders module exists, this is the one line to replace (SEC-059).
 * A real guard receives { level, nodeId } and { session }, must only read, and answers true when an order that is not yet completed
 * or cancelled carries that place in its address.
 */
export const NO_ORDERS_MODULE_YET_GUARD = Object.freeze({ hasPendingOrders: async () => false });

const REASON_FIELD = Object.freeze({
  LEVEL_NOT_VALID: 'level',
  PIN_CODE_NOT_VALID: 'code',
  CODE_NOT_VALID: 'code',
  NAME_NOT_VALID: 'name',
  STATUS_NOT_VALID: 'status',
  SORT_ORDER_NOT_VALID: 'sortOrder',
});

// `message` is always a fixed code, never text the caller sent.
const validation = (errors) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', { meta: { errors } });
const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
/** The customers a Super Admin chose to deactivate with a place (D-0213): up to 50 distinct ids, or a problem message. */
export function parseAlsoDeactivate(raw) {
  if (raw === undefined || raw === null) return { ok: true, ids: [] };
  if (!Array.isArray(raw) || raw.length > 50) return { ok: false, reason: 'ALSO_DEACTIVATE_NOT_VALID' };
  const ids = [];
  for (const x of raw) {
    if (typeof x !== 'string' || !HEX24.test(x) || ids.includes(x)) return { ok: false, reason: 'ALSO_DEACTIVATE_NOT_VALID' };
    ids.push(x);
  }
  return { ok: true, ids };
}
/** The customers to reactivate in the same save that switches a place back on (D-0218): 1 to 500 distinct ids and a reason of 3 to 500. */
export function parseAlsoReactivate(ids, reason) {
  if (ids === undefined || ids === null)
    return reason === undefined || reason === null
      ? { ok: true, ids: [], reason: null }
      : { ok: false, path: 'alsoReactivateReason', reason: 'ALSO_REACTIVATE_NOT_APPLICABLE' };
  if (!Array.isArray(ids) || ids.length > 500) return { ok: false, path: 'alsoReactivateCustomerIds', reason: 'ALSO_REACTIVATE_NOT_VALID' };
  const seen = [];
  for (const x of ids) {
    if (typeof x !== 'string' || !HEX24.test(x) || seen.includes(x))
      return { ok: false, path: 'alsoReactivateCustomerIds', reason: 'ALSO_REACTIVATE_NOT_VALID' };
    seen.push(x);
  }
  if (seen.length === 0)
    return reason === undefined || reason === null
      ? { ok: true, ids: [], reason: null }
      : { ok: false, path: 'alsoReactivateReason', reason: 'ALSO_REACTIVATE_NOT_APPLICABLE' };
  const text = typeof reason === 'string' ? reason.trim() : '';
  if (text.length < 3 || text.length > 500) return { ok: false, path: 'alsoReactivateReason', reason: 'LENGTH_3_TO_500' };
  return { ok: true, ids: seen, reason: text };
}
const idOf = (raw) => (typeof raw === 'string' && HEX24.test(raw) ? new ObjectId(raw) : null);

export function toGeoResource(doc, { detail = false } = {}) {
  const out = {
    id: String(doc._id),
    level: doc.type,
    code: doc.code,
    name: { en: doc.nameEn, hi: doc.nameHi },
    status: doc.active ? 'ACTIVE' : 'INACTIVE',
    sortOrder: doc.sortOrder,
  };
  if (doc.parentId) out.parentId = String(doc.parentId);
  // The version and the dates are for the people who edit the master. The public pickers do not show them.
  if (detail) {
    out.version = doc.version;
    out.createdAt = doc.createdAt.toISOString();
    out.updatedAt = doc.updatedAt.toISOString();
  }
  return out;
}

const auditView = (doc) => ({
  level: doc.type,
  code: doc.code,
  parentId: doc.parentId ? String(doc.parentId) : null,
  name: { en: doc.nameEn, hi: doc.nameHi },
  status: doc.active ? 'ACTIVE' : 'INACTIVE',
  sortOrder: doc.sortOrder,
  version: doc.version,
});

const encodeCursor = (d) => Buffer.from(JSON.stringify({ o: d.sortOrder, c: d.code, t: d.type })).toString('base64url');
function decodeCursor(raw) {
  try {
    if (typeof raw !== 'string' || raw.length === 0 || raw.length > 200) throw new Error('shape');
    const c = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    const ok =
      Number.isInteger(c?.o) &&
      c.o >= 0 &&
      c.o <= rules.SORT_ORDER_MAX &&
      typeof c.c === 'string' &&
      CURSOR_CODE.test(c.c) &&
      rules.GEO_LEVELS.includes(c.t);
    if (!ok) throw new Error('shape');
    return c;
  } catch {
    throw new ApiError(400, 'INVALID_CURSOR', 'Invalid cursor', 'The cursor is not valid. Start again from the first page.');
  }
}

export function createGeographyService({
  client,
  db,
  clock = () => new Date(),
  areaGuard,
  areaCascade = null,
  outbox = null,
  log = () => {},
}) {
  if (!areaGuard || typeof areaGuard.hasPendingOrders !== 'function')
    throw new TypeError('areaGuard is required (see NO_ORDERS_MODULE_YET_GUARD)');
  const nodes = db.collection(GEO_NODES);

  // One page in the order (sortOrder, code, type). The cursor carries those three values, so paging never skips or repeats a place.
  async function page(filter, query, { detail }) {
    const limit = parseLimit(query.limit);
    const f = { ...filter };
    if (query.cursor !== undefined) {
      const c = decodeCursor(query.cursor);
      f.$or = [{ sortOrder: { $gt: c.o } }, { sortOrder: c.o, code: { $gt: c.c } }, { sortOrder: c.o, code: c.c, type: { $gt: c.t } }];
    }
    const rows = await nodes
      .find(f)
      .sort({ sortOrder: 1, code: 1, type: 1 })
      .limit(limit + 1)
      .toArray();
    const more = rows.length > limit;
    const items = more ? rows.slice(0, limit) : rows;
    return { items: items.map((r) => toGeoResource(r, { detail })), nextCursor: more ? encodeCursor(items[items.length - 1]) : null };
  }

  // True when the place and every place above it is active.
  async function chainIsActive(start) {
    let current = start;
    for (let depth = 0; depth < rules.GEO_LEVELS.length; depth += 1) {
      if (!current.active) return false;
      if (current.parentId === null) return true;
      current = await nodes.findOne({ _id: current.parentId });
      if (!current) return false;
    }
    return false; // deeper than five levels can only mean damaged data: treat it as not usable
  }

  function parentFor(level, raw) {
    if (level === 'STATE') {
      if (raw !== null && raw !== undefined) throw validation([{ path: 'parentId', message: 'PARENT_NOT_ALLOWED' }]);
      return null;
    }
    const id = idOf(raw);
    if (!id) throw validation([{ path: 'parentId', message: 'PARENT_REQUIRED' }]);
    return id;
  }

  // The stored places an import file talks about, found by level and code in groups of 1000 (never the whole master).
  async function loadStored(rows) {
    const wanted = new Map();
    const add = (type, code) => {
      const c = rules.normaliseCode(code);
      if (!c || !rules.codeIsValid(type, c)) return;
      if (!wanted.has(type)) wanted.set(type, new Set());
      wanted.get(type).add(c);
    };
    for (const r of rows) {
      const level = String(r.by.level ?? '')
        .trim()
        .toUpperCase();
      if (!rules.GEO_LEVELS.includes(level)) continue;
      add(level, r.by.code);
      if (level !== 'STATE') add(rules.PARENT_LEVEL[level], r.by.parent_code);
    }
    const out = [];
    for (const [type, codes] of wanted) {
      const list = [...codes];
      for (let i = 0; i < list.length; i += LOOKUP_CHUNK) {
        const docs = await nodes.find({ type, code: { $in: list.slice(i, i + LOOKUP_CHUNK) } }).toArray();
        for (const d of docs)
          out.push({
            id: String(d._id),
            type: d.type,
            code: d.code,
            parentId: d.parentId ? String(d.parentId) : null,
            nameEn: d.nameEn,
            nameHi: d.nameHi,
            active: d.active,
            sortOrder: d.sortOrder,
            version: d.version,
          });
      }
    }
    return out;
  }

  // Every PIN code below a place (village or city, then PIN codes), found level by level.
  async function pinCodesUnder(nodeId, session) {
    let parents = [nodeId];
    for (const type of ['VILLAGE_CITY', 'PIN_CODE']) {
      const rows = await nodes.find({ parentId: { $in: parents }, type }, { session, projection: { _id: 1 } }).toArray();
      parents = rows.map((r) => r._id);
      if (parents.length === 0) return [];
    }
    return parents.map(String);
  }

  // Every stored reference to a place. A new collection that names one must be added here, or removal could orphan it.
  async function usesOf(node, session) {
    const id = node._id;
    const text = String(id);
    const found = [];
    const has = async (label, collection, filter) => {
      if (found.includes(label)) return;
      if ((await db.collection(collection).countDocuments(filter, { session, limit: 1 })) > 0) found.push(label);
    };
    await has('PLACES_BELOW', GEO_NODES, { parentId: id });
    await has('CUSTOMERS', 'customerAddresses', { $or: ID_KEYS.map((k) => ({ [k]: id })) });
    await has('CUSTOMERS', 'customerProfiles', { primaryPinCodeId: id });
    // a sign-up that has not confirmed its e-mail yet keeps the ids as text
    await has('CUSTOMERS', 'users', { $or: ID_KEYS.map((k) => ({ [`pendingRegistration.address.${k}`]: { $in: [id, text] } })) });
    for (const name of ['orders', 'tickets', 'ledgerAccounts', 'cashCollectionRequests']) await has('RECORDS', name, { pinCodeId: id });
    await has('PRICES', 'priceRules', { pinCodeId: id });
    await has('PRICES', 'priceClassDefaults', { pinCodeId: id });
    await has('PRODUCTS', 'products', { 'serviceability.pinCodeIds': id });
    await has('MARKETING', 'marketingPinAssignments', { pinCodeIds: id });
    await has('ADS', 'advertisements', { 'targeting.pinCodeIds': id });
    await has('COUPONS', 'coupons', { $or: [{ 'targeting.pinCodeIds': id }, { 'targeting.districtIds': id }] });
    return found;
  }

  const service = {
    // level STATE takes no parent; every other level needs its parent's id in the query (named by `parentParam`).
    async listPublic({ level, parentParam, query = {} }) {
      const filter = { type: level, active: true };
      if (level !== 'STATE') {
        const parentId = idOf(query[parentParam]);
        if (!parentId) throw validation([{ path: parentParam, message: 'ID_NOT_VALID' }]);
        const parent = await nodes.findOne({ _id: parentId });
        // An unknown, wrong-level or switched-off parent is an empty list, the same answer in every case.
        if (!parent || parent.type !== rules.PARENT_LEVEL[level] || !(await chainIsActive(parent))) return { items: [], nextCursor: null };
        filter.parentId = parentId;
      }
      return page(filter, query, { detail: false });
    },

    // D-0214: the customers a Taluka or PIN code's deactivation switched off, for the Super Admin to review before switching it back on.
    async reactivationPreview({ id }) {
      const oid = idOf(id);
      const node = oid ? await nodes.findOne({ _id: oid }) : null;
      if (!node) throw notFound();
      if (node.type !== 'TALUKA' && node.type !== 'PIN_CODE') throw validation([{ path: 'id', message: 'LEVEL_NOT_PREVIEWABLE' }]);
      if (!areaCascade) throw new TypeError('areaCascade is required for the preview');
      const found = await areaCascade.reactivationPreviewForArea({ nodeId: String(oid) });
      const above = node.parentId ? await nodes.findOne({ _id: node.parentId }) : null;
      const chainActive = above ? await chainIsActive(above) : true; // the places above; the place itself is switched on by the same Save
      return { level: node.type, placeActive: node.active === true, chainActive, ...found };
    },

    // D-0214: reactivate customers this place's deactivation switched off. The place must be on again, with every place above it.
    async reactivateCustomers({ id, body, actor, ip, requestId }) {
      const oid = idOf(id);
      const node = oid ? await nodes.findOne({ _id: oid }) : null;
      if (!node) throw notFound();
      if (node.type !== 'TALUKA' && node.type !== 'PIN_CODE') throw validation([{ path: 'id', message: 'LEVEL_NOT_PREVIEWABLE' }]);
      if (!(await chainIsActive(node)))
        throw new ApiError(
          409,
          'GEO_PLACE_NOT_ACTIVE',
          'Place is not active',
          'Switch the place, and every place above it, back on before reactivating its customers.',
        );
      const done = await areaCascade.reactivateForArea({
        nodeId: String(oid),
        customerIds: body?.customerIds,
        reason: body?.reason,
        actor,
        ip,
        requestId,
      });
      await appendAuditEvent(
        db,
        {
          actorUserId: String(actor.id),
          actorRole: actor.role,
          actorName: actor.fullName,
          action: 'nodes.reactivate_customers',
          module: 'geography',
          targetType: 'geoNode',
          targetId: String(oid),
          before: null,
          after: { customersReactivated: done.reactivated },
          ip: ip ?? null,
          requestId,
          reason: String(body.reason).trim(),
        },
        { clock },
      );
      return done;
    },

    // D-0209: what switching a Taluka or PIN code off would do to its customers. Read only.
    async deactivationPreview({ id }) {
      const oid = idOf(id);
      const node = oid ? await nodes.findOne({ _id: oid }) : null;
      if (!node) throw notFound();
      if (node.type !== 'TALUKA' && node.type !== 'PIN_CODE') throw validation([{ path: 'id', message: 'LEVEL_NOT_PREVIEWABLE' }]);
      if (!areaCascade) throw new TypeError('areaCascade is required for the preview');
      const counts = await areaCascade.previewForArea({ level: node.type, nodeId: String(oid) });
      const pendingOrders = await areaGuard.hasPendingOrders({ level: node.type, nodeId: String(oid) });
      return { level: node.type, ...counts, pendingOrders };
    },

    async listAdmin(query = {}) {
      const filter = {};
      if (query.level !== undefined) {
        if (typeof query.level !== 'string' || !rules.GEO_LEVELS.includes(query.level))
          throw validation([{ path: 'level', message: 'LEVEL_NOT_VALID' }]);
        filter.type = query.level;
      }
      if (query.parentId !== undefined) {
        const parentId = idOf(query.parentId);
        if (!parentId) throw validation([{ path: 'parentId', message: 'ID_NOT_VALID' }]);
        filter.parentId = parentId;
      }
      if (query.status !== undefined) {
        if (query.status !== 'ACTIVE' && query.status !== 'INACTIVE') throw validation([{ path: 'status', message: 'STATUS_NOT_VALID' }]);
        filter.active = query.status === 'ACTIVE';
      }
      return page(filter, query, { detail: true });
    },

    async create({ body, actor, ip, requestId }) {
      if (body?.alsoDeactivateCustomerIds !== undefined)
        throw validation([{ path: 'alsoDeactivateCustomerIds', message: 'ALSO_DEACTIVATE_NOT_APPLICABLE' }]);
      const checked = rules.checkNode({
        level: body?.level,
        code: body?.code,
        name: body?.name,
        status: body?.status,
        sortOrder: body?.sortOrder,
      });
      if (!checked.ok) throw validation([{ path: REASON_FIELD[checked.reason], message: checked.reason }]);
      const v = checked.value;
      const parentId = parentFor(v.level, body.parentId);
      try {
        return await runInTransaction(client, async (session) => {
          if (parentId !== null) {
            const parent = await nodes.findOne({ _id: parentId }, { session });
            if (!parent || parent.type !== rules.PARENT_LEVEL[v.level])
              throw validation([{ path: 'parentId', message: 'PARENT_NOT_FOUND' }]);
          }
          const doc = newVersioned(
            { type: v.level, code: v.code, parentId, nameEn: v.nameEn, nameHi: v.nameHi, active: v.active, sortOrder: v.sortOrder },
            clock(),
          );
          doc._id = (await nodes.insertOne(doc, { session })).insertedId;
          await appendAuditEvent(
            db,
            {
              actorUserId: String(actor.id),
              actorRole: actor.role,
              actorName: actor.fullName,
              action: 'nodes.create',
              module: 'geography',
              targetType: 'geoNode',
              targetId: String(doc._id),
              before: null,
              after: auditView(doc),
              ip: ip ?? null,
              requestId,
              reason: null,
            },
            { session, clock },
          );
          return doc;
        });
      } catch (err) {
        if (err?.code === 11000)
          throw new ApiError(409, 'GEO_NODE_EXISTS', 'Place already exists', 'A place with this level and code already exists.');
        throw err;
      }
    },

    // The body is the same shape as for create (the contract has one request schema). Level, code and parent must equal what is
    // stored: a place never moves and never changes its code. Names, sort order and status can change. The caller must send the
    // version it loaded in If-Match.
    async update({ id, ifMatch, body, actor, ip, requestId }) {
      const oid = idOf(id);
      if (!oid) throw notFound();
      const expected = parseIfMatch(ifMatch);
      const sortGiven = body?.sortOrder !== undefined;
      const checked = rules.checkNode({
        level: body?.level,
        code: body?.code,
        name: body?.name,
        status: body?.status,
        sortOrder: body?.sortOrder,
      });
      if (!checked.ok) throw validation([{ path: REASON_FIELD[checked.reason], message: checked.reason }]);
      const v = checked.value;
      const also = parseAlsoDeactivate(body?.alsoDeactivateCustomerIds);
      if (!also.ok) throw validation([{ path: 'alsoDeactivateCustomerIds', message: also.reason }]);
      const back = parseAlsoReactivate(body?.alsoReactivateCustomerIds, body?.alsoReactivateReason);
      if (!back.ok) throw validation([{ path: back.path, message: back.reason }]);
      let cascade = null;
      let reactivated = null;
      const result = await runInTransaction(client, async (session) => {
        cascade = null;
        reactivated = null;
        const current = await nodes.findOne({ _id: oid }, { session });
        if (!current) throw notFound();
        if (current.version !== expected)
          throw new ApiError(412, 'VERSION_MISMATCH', 'Version mismatch', 'The record changed since you loaded it. Reload and try again.');
        const fixed = [];
        if (v.level !== current.type) fixed.push({ path: 'level', message: 'LEVEL_CANNOT_CHANGE' });
        if (v.code !== current.code) fixed.push({ path: 'code', message: 'CODE_CANNOT_CHANGE' });
        const sentParent = body.parentId === null || body.parentId === undefined ? '' : String(idOf(body.parentId) ?? 'x');
        if (sentParent !== (current.parentId ? String(current.parentId) : ''))
          fixed.push({ path: 'parentId', message: 'PARENT_CANNOT_CHANGE' });
        if (fixed.length > 0) throw validation(fixed);

        const set = {};
        if (v.nameEn !== current.nameEn) set.nameEn = v.nameEn;
        if (v.nameHi !== current.nameHi) set.nameHi = v.nameHi;
        if (sortGiven && v.sortOrder !== current.sortOrder) set.sortOrder = v.sortOrder;
        if (v.active !== current.active) set.active = v.active;
        const switchesOff = set.active === false && (current.type === 'TALUKA' || current.type === 'PIN_CODE');
        if (also.ids.length > 0 && !switchesOff)
          throw validation([{ path: 'alsoDeactivateCustomerIds', message: 'ALSO_DEACTIVATE_NOT_APPLICABLE' }]);
        const switchesOn = set.active === true && (current.type === 'TALUKA' || current.type === 'PIN_CODE');
        if (back.ids.length > 0 && !switchesOn)
          throw validation([{ path: 'alsoReactivateCustomerIds', message: 'ALSO_REACTIVATE_NOT_APPLICABLE' }]);
        if (back.ids.length > 0 && current.parentId && !(await chainIsActive(await nodes.findOne({ _id: current.parentId }, { session }))))
          throw new ApiError(
            409,
            'GEO_PLACE_NOT_ACTIVE',
            'Place is not active',
            'Switch the place, and every place above it, back on before reactivating its customers.',
          );
        if (Object.keys(set).length === 0) return current; // nothing to change: no write, no new version, no audit event

        if (set.active === false && (await areaGuard.hasPendingOrders({ level: current.type, nodeId: String(current._id) }, { session })))
          throw new ApiError(
            409,
            'GEO_AREA_HAS_PENDING_ORDERS',
            'Pending orders in this area',
            'This place cannot be deactivated while orders for it are pending. Resolve those orders first.',
          );

        const updated = await updateVersioned(nodes, { _id: oid }, expected, { $set: set }, { session, now: clock });
        // PRD 8.3: switching a Taluka or PIN code off switches off the customers who live only there, and Marketing assignments.
        if (set.active === false && areaCascade && (current.type === 'TALUKA' || current.type === 'PIN_CODE')) {
          const pinIds = current.type === 'TALUKA' ? await pinCodesUnder(oid, session) : [];
          cascade = await areaCascade.deactivateForArea({
            level: current.type,
            nodeId: String(oid),
            pinIds,
            alsoDeactivate: also.ids,
            actor,
            ip,
            requestId,
            session,
          });
        }
        // D-0218: the ticked customers come back in this same transaction, so a customer who cannot come back undoes the switch-on too.
        if (back.ids.length > 0) {
          try {
            reactivated = await areaCascade.reactivateForArea({
              nodeId: String(oid),
              customerIds: back.ids,
              reason: back.reason,
              actor,
              ip,
              requestId,
              session,
            });
          } catch (err) {
            const first = err?.meta?.errors?.[0];
            if (err instanceof ApiError && err.status === 422 && first)
              throw validation([
                { path: first.path === 'reason' ? 'alsoReactivateReason' : 'alsoReactivateCustomerIds', message: first.message },
              ]);
            throw err;
          }
        }
        await appendAuditEvent(
          db,
          {
            actorUserId: String(actor.id),
            actorRole: actor.role,
            actorName: actor.fullName,
            action: 'nodes.update',
            module: 'geography',
            targetType: 'geoNode',
            targetId: String(oid),
            before: auditView(current),
            after: {
              ...auditView(updated),
              ...(cascade
                ? {
                    customersDeactivated: cascade.deactivated,
                    customersDeactivatedByChoice: cascade.deactivatedByChoice,
                    customersKeptWithOtherAddress: cascade.keptWithOtherAddress,
                    customersNotActive: cascade.skipped,
                    marketingAssignmentsChanged: cascade.assignmentsChanged,
                  }
                : {}),
              ...(reactivated ? { customersReactivated: reactivated.reactivated } : {}),
            },
            ip: ip ?? null,
            requestId,
            reason: reactivated ? back.reason : null,
          },
          { session, clock },
        );
        return updated;
      });
      // After the commit, best effort: tell each deactivated customer that the status changed (never why).
      for (const m of [...(cascade?.emails ?? []), ...(reactivated?.emails ?? [])]) {
        try {
          await outbox?.enqueue(m);
        } catch {
          log('error', { message: 'could not queue a customer status e-mail after an area change' });
        }
      }
      return result;
    },

    // Takes out a place that was entered by mistake (D-0305): a place never moves or changes its code, so a PIN code loaded under
    // the wrong village could otherwise never be put right. Only a place that is switched off and that nothing has ever used can go;
    // anything an address, order or price once named stays, so an accepted address still names the same place.
    async remove({ id, body, actor, ip, requestId }) {
      const oid = idOf(id);
      if (!oid) throw notFound();
      const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
      if (reason.length < 5 || reason.length > 500) throw validation([{ path: 'reason', message: 'REASON_LENGTH' }]);
      if (body.confirmed !== true) throw validation([{ path: 'confirmed', message: 'MUST_BE_TRUE' }]);
      await runInTransaction(client, async (session) => {
        const current = await nodes.findOne({ _id: oid }, { session });
        if (!current) throw notFound();
        if (current.version !== body.expectedVersion)
          throw new ApiError(412, 'VERSION_MISMATCH', 'Version mismatch', 'The record changed since you loaded it. Reload and try again.');
        if (current.active)
          throw new ApiError(409, 'GEO_PLACE_STILL_ACTIVE', 'Switch it off first', 'Switch the place off before removing it.');
        const used = await usesOf(current, session);
        if (used.length > 0)
          throw new ApiError(
            409,
            'GEO_PLACE_IN_USE',
            'Place is in use',
            'This place has been used and cannot be removed. It can stay switched off.',
            { meta: { errors: used.map((u) => ({ path: 'uses', message: u })) } },
          );
        const gone = await nodes.deleteOne({ _id: oid, version: current.version }, { session });
        if (gone.deletedCount !== 1)
          throw new ApiError(412, 'VERSION_MISMATCH', 'Version mismatch', 'The record changed since you loaded it. Reload and try again.');
        await appendAuditEvent(
          db,
          {
            actorUserId: String(actor.id),
            actorRole: actor.role,
            actorName: actor.fullName,
            action: 'nodes.remove',
            module: 'geography',
            targetType: 'geoNode',
            targetId: String(oid),
            before: auditView(current),
            after: null,
            ip: ip ?? null,
            requestId,
            reason,
          },
          { session, clock },
        );
      });
    },

    // Registration: the five places named by the address must exist, form one chain, and all be active. Answers null when they do
    // not, otherwise what an address row needs to keep as its own COPY (the PIN code and the English place names), so a later
    // change to the master never rewrites an address that was accepted (Blueprint 5.3.4).
    async resolveServiceableAddress(address) {
      const ids = ID_KEYS.map((k) => idOf(address?.[k]));
      if (ids.some((i) => i === null) || new Set(ids.map(String)).size !== ID_KEYS.length) return null;
      const docs = await nodes.find({ _id: { $in: ids } }).toArray();
      if (docs.length !== ID_KEYS.length) return null;
      const byId = new Map(docs.map((d) => [String(d._id), d]));
      let above = null;
      for (let i = 0; i < ids.length; i += 1) {
        const d = byId.get(String(ids[i]));
        if (d.type !== rules.GEO_LEVELS[i] || !d.active) return null;
        if ((d.parentId ? String(d.parentId) : '') !== (above ? String(above._id) : '')) return null;
        above = d;
      }
      const name = (i) => byId.get(String(ids[i])).nameEn;
      return {
        pinCode: byId.get(String(ids[4])).code,
        stateName: name(0),
        districtName: name(1),
        talukaName: name(2),
        villageCityName: name(3),
      };
    },

    async isServiceableAddress(address) {
      return (await service.resolveServiceableAddress(address)) !== null;
    },

    // ---- import tool (apps/api/scripts/import-geography.js) ----
    // Reads the file text and the stored places it mentions, and returns what an import WOULD do. Writes nothing.
    async previewImport(text) {
      const parsed = rules.parseGeoCsv(text);
      if (parsed.fileError) return { fileError: parsed.fileError };
      const plan = rules.planImport(parsed.rows, await loadStored(parsed.rows));
      const rejected = [...parsed.rejected, ...plan.rejected].sort((a, b) => a.line - b.line);
      return {
        header: parsed.header,
        plan,
        rejected,
        counts: {
          rows: parsed.rows.length + parsed.rejected.length,
          creates: plan.creates.length,
          updates: plan.updates.length,
          unchanged: plan.unchanged,
          statusNotApplied: plan.statusNotApplied.length,
          rejected: rejected.length,
          warnings: plan.warnings.length,
        },
      };
    },

    // Writes a plan. New places go in batches of 500, each batch ONE transaction together with ONE audit event that lists the
    // level and code of every place in it. A stopped run is safe to repeat: the next preview sees what is already stored.
    // A change to a stored place is its own transaction and audit event; if someone edited that place after the preview, it is
    // skipped and reported, not overwritten.
    async applyImport({ plan, runId, fileSha256, operator }) {
      const actor = { id: null, role: 'SYSTEM', fullName: `operator script (${String(operator).trim().slice(0, 80)})` };
      const ids = new Map(plan.creates.map((c) => [`${c.level}:${c.code}`, new ObjectId()]));
      const audit = (session, targetId, before, after) =>
        appendAuditEvent(
          db,
          {
            actorUserId: null,
            actorRole: actor.role,
            actorName: actor.fullName,
            action: 'nodes.import',
            module: 'geography',
            targetType: 'geoImport',
            targetId,
            before,
            after,
            ip: null,
            requestId: runId,
            reason: 'Location master import by an operator',
          },
          { session, clock },
        );
      let created = 0;
      let batches = 0;
      try {
        for (let i = 0; i < plan.creates.length; i += CREATE_CHUNK) {
          const chunk = plan.creates.slice(i, i + CREATE_CHUNK);
          await runInTransaction(client, async (session) => {
            const at = clock();
            const docs = chunk.map((c) => {
              const parentId = c.parent === null ? null : c.parent.dbId !== undefined ? new ObjectId(c.parent.dbId) : ids.get(c.parent.key);
              if (c.parent !== null && !parentId) throw new TypeError('import plan has a parent that is not in the plan');
              return newVersioned(
                {
                  _id: ids.get(`${c.level}:${c.code}`),
                  type: c.level,
                  code: c.code,
                  parentId,
                  nameEn: c.nameEn,
                  nameHi: c.nameHi,
                  active: c.active,
                  sortOrder: c.sortOrder,
                },
                at,
              );
            });
            await nodes.insertMany(docs, { session, ordered: true });
            await audit(session, runId, null, { runId, fileSha256, batch: batches + 1, created: chunk.map((c) => [c.level, c.code]) });
          });
          created += chunk.length;
          batches += 1;
        }
      } catch (err) {
        if (err?.code === 11000 || err?.writeErrors?.some?.((e) => e.code === 11000))
          throw new ApiError(
            409,
            'GEO_IMPORT_CONFLICT',
            'Import conflict',
            `A place in the file was added by someone else while the import ran. ${created} new places were saved before it stopped. Run the import again: it carries on from there.`,
          );
        throw err;
      }
      let updated = 0;
      const skipped = [];
      for (const u of plan.updates) {
        try {
          await runInTransaction(client, async (session) => {
            const before = await nodes.findOne({ _id: new ObjectId(u.id) }, { session });
            await updateVersioned(nodes, { _id: new ObjectId(u.id) }, u.version, { $set: u.changes }, { session, now: clock });
            const old = Object.fromEntries(Object.keys(u.changes).map((k) => [k, before?.[k] ?? null]));
            await audit(
              session,
              runId,
              { level: u.level, code: u.code, changes: old },
              { runId, fileSha256, level: u.level, code: u.code, changes: u.changes },
            );
          });
          updated += 1;
        } catch (err) {
          if (err instanceof ApiError && err.status === 412)
            skipped.push({ line: u.line, level: u.level, code: u.code, reason: 'CHANGED_DURING_IMPORT' });
          else throw err;
        }
      }
      return { created, updated, batches, skipped };
    },
  };
  return Object.freeze(service);
}
