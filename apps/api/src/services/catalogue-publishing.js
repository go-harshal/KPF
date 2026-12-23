// What a published product or category is waiting to change, and what each publish looked like (PRD 9.4; D-0275).
//  - Content is what a person can edit. Status, version, category codes and SKUs are not content.
//  - A published record keeps its live fields; a change waits in `pending` until someone publishes it, now or at a set time.
//  - Version rows are insert-only: nothing here updates or deletes them.
import { ObjectId } from 'mongodb';
import { ApiError, authz } from '@kpf/shared';
import { CATALOGUE_VERSIONS } from '../db/catalogue.js';
import { USER_RESTRICTIONS } from '../db/user-restrictions.js';

const KEYS = Object.freeze({
  product: Object.freeze([
    'name',
    'description',
    'storageInstructions',
    'qualityInformation',
    'categoryId',
    'unitId',
    'unitCode',
    'visibility',
    'orderable',
    'serviceability',
    'imageAssetIds',
    'taxCode',
    'gstRateBps',
    'variants',
  ]),
  category: Object.freeze(['name', 'description', 'parentId', 'sortOrder']),
});

// A product saved before there was an "orderable" setting can be ordered.
export const contentOf = (type, doc) =>
  Object.fromEntries(KEYS[type].map((k) => [k, k === 'orderable' ? doc[k] !== false : (doc[k] ?? null)]));

// The same values in one fixed form, so two contents can be compared: ids as text, keys sorted, absent and empty alike.
function canonical(v) {
  if (v === null || v === undefined) return null;
  if (v instanceof ObjectId) return String(v);
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return v.map(canonical);
  if (typeof v !== 'object') return v;
  const out = {};
  for (const k of Object.keys(v).sort()) {
    const c = canonical(v[k]);
    const empty = c === null || (typeof c === 'object' && !Array.isArray(c) && Object.keys(c).length === 0);
    if (!empty) out[k] = c;
  }
  return out;
}
// Which customer types and PIN codes are ticked matters; the order they were ticked in does not. Picture order does matter.
const comparable = (k, v) => {
  if (k === 'orderable') return v !== false;
  return k === 'serviceability' && v
    ? { pinCodeIds: (v.pinCodeIds ?? []).map(String).sort(), customerTypes: [...(v.customerTypes ?? [])].sort() }
    : canonical(v);
};

/** The content keys whose values differ. unitCode always moves with unitId, so it is not listed by itself. */
export const changedFields = (type, before, after) =>
  KEYS[type].filter((k) => k !== 'unitCode' && JSON.stringify(comparable(k, before[k])) !== JSON.stringify(comparable(k, after[k])));
export const sameContent = (type, a, b) => changedFields(type, a, b).length === 0;

// ---------------------------------------------------------------------------------------------------- audit values
const MAX_TEXT = 1000;
const MAX_AUDIT_BYTES = 48 * 1024;
const cut = (v) => {
  if (Array.isArray(v)) return v.map(cut);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cut(x)]));
  return typeof v === 'string' && v.length > MAX_TEXT ? `${v.slice(0, MAX_TEXT)}…` : v;
};
// Variant attribute names are typed by people, so they are kept as "name=value" text, never as field names.
const variantsForAudit = (list) =>
  (list ?? []).map((v) => ({
    code: v.code,
    name: canonical(v.name),
    isActive: v.isActive !== false,
    attributes: Object.entries(v.attributes ?? {}).map(([k, x]) => `${k}=${x}`),
    attributesHi: Object.entries(v.attributesHi ?? {}).map(([k, x]) => `${k}=${x.name}: ${x.value}`),
  }));

/** Old or new values of the changed fields for the audit record. Long texts are cut; the version history keeps the full content. */
export function auditValues(type, content, fields) {
  const out = { fields };
  for (const f of fields) out[f] = f === 'variants' ? variantsForAudit(content[f]) : cut(canonical(content[f]));
  return Buffer.byteLength(JSON.stringify(out)) > MAX_AUDIT_BYTES ? { fields } : out;
}

// ---------------------------------------------------------------------------------------------------- version history
export const actorDoc = (a) => ({ id: String(a.id), role: a.role, fullName: a.fullName });
const brief = (a) => ({ fullName: a.fullName, role: a.role });

export async function latestNumber(db, type, targetId, session) {
  const row = await db
    .collection(CATALOGUE_VERSIONS)
    .find({ targetType: type, targetId }, { session, projection: { number: 1 } })
    .sort({ number: -1 })
    .limit(1)
    .next();
  return row?.number ?? 0;
}

export async function recordVersion(db, { type, targetId, content, publishedAt, publishedBy, via, restoredFrom = null, at }, session) {
  const number = (await latestNumber(db, type, targetId, session)) + 1;
  await db
    .collection(CATALOGUE_VERSIONS)
    .insertOne({ targetType: type, targetId, number, content, publishedAt, publishedBy, via, restoredFrom, createdAt: at }, { session });
  return number;
}

/** What was live before versions were kept is saved before it is replaced or taken down, so it can still be restored. */
export async function keepLive(db, type, doc, at, session) {
  if (doc.status !== 'PUBLISHED' || (await latestNumber(db, type, doc._id, session)) > 0) return;
  await recordVersion(
    db,
    {
      type,
      targetId: doc._id,
      content: contentOf(type, doc),
      publishedAt: doc.publishedAt ?? null,
      publishedBy: null,
      via: 'EARLIER',
      at,
    },
    session,
  );
}

export async function findVersion(db, type, targetId, number, session) {
  const row = await db.collection(CATALOGUE_VERSIONS).findOne({ targetType: type, targetId, number }, { session });
  if (!row)
    throw new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', {
      meta: { errors: [{ path: 'versionNo', message: 'VERSION_NOT_FOUND' }] },
    });
  return row;
}

const cursorOf = (n) => Buffer.from(String(n)).toString('base64url');
function numberFromCursor(cursor) {
  const text = typeof cursor === 'string' ? Buffer.from(cursor, 'base64url').toString() : '';
  if (!/^\d{1,9}$/.test(text))
    throw new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', {
      meta: { errors: [{ path: 'cursor', message: 'CURSOR_NOT_VALID' }] },
    });
  return Number(text);
}

/** Published versions, newest first. `present` turns stored content into the fields the API shows. */
export async function versionPage(db, type, doc, { limit, cursor, present }) {
  const filter = { targetType: type, targetId: doc._id };
  if (cursor !== undefined) filter.number = { $lt: numberFromCursor(cursor) };
  const rows = await db
    .collection(CATALOGUE_VERSIONS)
    .find(filter)
    .sort({ number: -1 })
    .limit(limit + 1)
    .toArray();
  const newest = await latestNumber(db, type, doc._id);
  const more = rows.length > limit;
  const shown = more ? rows.slice(0, limit) : rows;
  return {
    items: shown.map((r) => ({
      number: r.number,
      via: r.via,
      current: doc.status === 'PUBLISHED' && r.number === newest,
      ...(r.publishedAt ? { publishedAt: r.publishedAt.toISOString() } : {}),
      ...(r.publishedBy ? { publishedBy: brief(r.publishedBy) } : {}),
      ...(r.restoredFrom ? { restoredFrom: r.restoredFrom } : {}),
      content: present(r.content),
    })),
    nextCursor: more ? cursorOf(shown[shown.length - 1].number) : null,
  };
}

/** The waiting parts of a resource. `present` is given only where the whole waiting content should be shown (one record). */
export function waitingOf(type, doc, present) {
  return {
    ...(doc.pending
      ? {
          pendingChanges: {
            fields: changedFields(type, contentOf(type, doc), doc.pending.content),
            updatedAt: doc.pending.at.toISOString(),
            updatedBy: brief(doc.pending.by),
            ...(doc.pending.restoredFrom ? { restoredFrom: doc.pending.restoredFrom } : {}),
            ...(present ? { content: present(doc.pending.content) } : {}),
          },
        }
      : {}),
    ...(doc.schedule ? { scheduledPublishAt: doc.schedule.at.toISOString(), scheduledBy: brief(doc.schedule.by) } : {}),
    ...(doc.scheduleProblems ? { scheduleProblems: { codes: doc.scheduleProblems.codes, at: doc.scheduleProblems.at.toISOString() } } : {}),
  };
}

/**
 * A timed publication runs on the authority of the person who set it: they must still be active and still allowed to change the
 * catalogue. Returns who they are now, or null.
 */
export async function scheduler(db, by) {
  if (!ObjectId.isValid(by?.id)) return null;
  const user = await db.collection('users').findOne({ _id: new ObjectId(by.id), principalType: 'MANAGEMENT', accountStatus: 'ACTIVE' });
  if (!user) return null;
  if (!(authz.POLICY.catalogue[user.managementRole] ?? []).some((g) => g.levels.includes('write'))) return null;
  const row = await db.collection(USER_RESTRICTIONS).findOne({ _id: user._id });
  if (!authz.allowsAfterRestrictions(row?.restrictions, 'catalogue', 'write')) return null;
  return { id: user._id, role: user.managementRole, fullName: user.fullName };
}
