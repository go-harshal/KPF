// Advertisements: list, create, edit, publish, pause, archive, and the one banner a customer is shown (D-0132; PRD 17.1, 9.4).
//  - A draft is a banner that is not live. Publishing needs a start and an end in the future, an available AD_BANNER image, a
//    destination that exists and targets that exist; every reason is listed. Scheduling and automatic expiry follow from the dates.
//  - A published or paused banner may change only its end date (the contract's PATCH carries the whole banner, so everything else must
//    be what is stored). Pause is Super Admin or General Manager; archive ("delete") is Super Admin only.
//  - A customer is shown at most one banner: of the live banners that match them, the most specific wins (a named customer, then a PIN
//    code, then a customer type, then everyone), then the one that started last. Targeting is never sent to the customer.
import { ObjectId } from 'mongodb';
import { ApiError } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { FILE_ASSETS } from '../db/assets.js';
import { ADS, AD_DESTINATIONS } from '../db/ads.js';
import { PRODUCTS } from '../db/catalogue.js';
import { COUPONS } from '../db/coupons.js';
import { CUSTOMER_ADDRESSES, CUSTOMER_PROFILES } from '../db/customers.js';
import { GEO_NODES } from '../db/geo.js';
import { runInTransaction } from '../db/transaction.js';
import { updateVersioned } from '../db/version.js';
import { decodeCursor, encodeCursor } from './onboarding-service.js';
import { parseLimit } from './session-service.js';

const CUSTOMER_TYPES = ['TRADER', 'RESTAURANT', 'SHOP_OWNER', 'CUSTOMER'];
export const MAX_TARGETS = 200;
const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const validation = (errors) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', { meta: { errors } });
const conflict = (code, detail, errors) => new ApiError(409, code, 'Not allowed', detail, errors ? { meta: { errors } } : undefined);
const stale = () =>
  new ApiError(412, 'VERSION_MISMATCH', 'Record changed', 'This advertisement was changed by someone else. Reload and try again.');
const oidOf = (v) => (typeof v === 'string' && ObjectId.isValid(v) && String(new ObjectId(v)) === v ? new ObjectId(v) : null);
const iso = (d) => (d ? new Date(d).toISOString() : undefined);
const actorDoc = (a) => ({ id: String(a.id), role: a.role, fullName: a.fullName });
const when = (v) => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(v)) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

export function statusOf(a, now) {
  if (a.status !== 'PUBLISHED') return a.status;
  if (a.endsAt && a.endsAt <= now) return 'EXPIRED';
  if (a.startsAt && a.startsAt > now) return 'SCHEDULED';
  return 'ACTIVE';
}

export function toAdResource(a, now, { forCustomer = false } = {}) {
  const t = a.targeting ?? {};
  return {
    id: String(a._id),
    title: a.title,
    ...(a.description ? { description: a.description } : {}),
    imageAssetId: String(a.imageAssetId),
    targeting: forCustomer
      ? {}
      : {
          customerTypes: t.customerTypes ?? [],
          customerIds: (t.customerIds ?? []).map(String),
          pinCodeIds: (t.pinCodeIds ?? []).map(String),
        },
    ...(a.startsAt ? { startsAt: iso(a.startsAt) } : {}),
    ...(a.endsAt ? { endsAt: iso(a.endsAt) } : {}),
    cta: {
      label: a.cta.label,
      destinationType: a.cta.destinationType,
      ...(a.cta.destinationId ? { destinationId: a.cta.destinationId } : {}),
    },
    status: statusOf(a, now),
    ...(forCustomer ? {} : { version: a.version }),
  };
}

function bilingualOf(v, field, max, { required }) {
  if (v === undefined) return required ? { error: { path: field, message: 'REQUIRED' } } : { value: undefined };
  const ok = (s) => typeof s === 'string' && s.trim().length >= 1 && s.length <= max;
  if (!v || typeof v !== 'object' || Array.isArray(v) || Object.keys(v).some((k) => !['en', 'hi'].includes(k)) || !ok(v.en) || !ok(v.hi))
    return { error: { path: field, message: 'BOTH_LANGUAGES_REQUIRED' } };
  return { value: { en: v.en.trim(), hi: v.hi.trim() } };
}

function idList(list, field) {
  if (list === undefined) return { value: [] };
  if (!Array.isArray(list) || list.length > MAX_TARGETS) return { error: { path: field, message: 'LIST_NOT_VALID' } };
  const out = [];
  for (const [n, v] of list.entries()) {
    const o = oidOf(v);
    if (!o || out.some((x) => x.equals(o))) return { error: { path: `${field}[${n}]`, message: o ? 'DUPLICATE' : 'ID_NOT_VALID' } };
    out.push(o);
  }
  return { value: out };
}

/** Check the whole banner as the contract sends it. Returns { value } or { error: {path, message} }. */
export function checkAd(body) {
  const title = bilingualOf(body.title, 'title', 200, { required: true });
  if (title.error) return title;
  const description = bilingualOf(body.description, 'description', 5000, { required: false });
  if (description.error) return description;
  const image = oidOf(body.imageAssetId);
  if (!image) return { error: { path: 'imageAssetId', message: 'ID_NOT_VALID' } };
  const t = body.targeting;
  if (
    !t ||
    typeof t !== 'object' ||
    Array.isArray(t) ||
    Object.keys(t).some((k) => !['customerTypes', 'customerIds', 'pinCodeIds'].includes(k))
  )
    return { error: { path: 'targeting', message: 'TARGETING_NOT_VALID' } };
  const types = t.customerTypes ?? [];
  if (!Array.isArray(types) || types.some((x) => !CUSTOMER_TYPES.includes(x)) || new Set(types).size !== types.length)
    return { error: { path: 'targeting.customerTypes', message: 'CUSTOMER_TYPES_NOT_VALID' } };
  const customerIds = idList(t.customerIds, 'targeting.customerIds');
  if (customerIds.error) return customerIds;
  const pinCodeIds = idList(t.pinCodeIds, 'targeting.pinCodeIds');
  if (pinCodeIds.error) return pinCodeIds;
  let startsAt = null;
  let endsAt = null;
  if (body.startsAt !== undefined && !(startsAt = when(body.startsAt))) return { error: { path: 'startsAt', message: 'DATE_NOT_VALID' } };
  if (body.endsAt !== undefined && !(endsAt = when(body.endsAt))) return { error: { path: 'endsAt', message: 'DATE_NOT_VALID' } };
  if (startsAt && endsAt && endsAt <= startsAt) return { error: { path: 'endsAt', message: 'END_BEFORE_START' } };
  const c = body.cta;
  if (
    !c ||
    typeof c !== 'object' ||
    Array.isArray(c) ||
    Object.keys(c).some((k) => !['label', 'destinationType', 'destinationId'].includes(k))
  )
    return { error: { path: 'cta', message: 'CTA_NOT_VALID' } };
  const label = bilingualOf(c.label, 'cta.label', 100, { required: true });
  if (label.error) return label;
  if (!AD_DESTINATIONS.includes(c.destinationType))
    return { error: { path: 'cta.destinationType', message: 'DESTINATION_TYPE_NOT_VALID' } };
  let destinationId = null;
  if (c.destinationId !== undefined) {
    const ok = c.destinationType === 'INTERNAL_PAGE' ? /^[a-z0-9][a-z0-9_/-]{0,99}$/.test(c.destinationId ?? '') : oidOf(c.destinationId);
    if (!ok) return { error: { path: 'cta.destinationId', message: 'DESTINATION_ID_NOT_VALID' } };
    destinationId = c.destinationId;
  }
  return {
    value: {
      title: title.value,
      description: description.value ?? null,
      imageAssetId: image,
      targeting: { customerTypes: types, customerIds: customerIds.value, pinCodeIds: pinCodeIds.value },
      startsAt,
      endsAt,
      cta: { label: label.value, destinationType: c.destinationType, destinationId },
    },
  };
}

// Everything a published banner locks, in one comparable string (the end date is left out).
const locked = (a) =>
  JSON.stringify([
    a.title,
    a.description ?? null,
    String(a.imageAssetId),
    a.targeting.customerTypes ?? [],
    (a.targeting.customerIds ?? []).map(String),
    (a.targeting.pinCodeIds ?? []).map(String),
    a.startsAt ? new Date(a.startsAt).getTime() : null,
    a.cta.label,
    a.cta.destinationType,
    a.cta.destinationId ?? null,
  ]);

export function createAdService({ client, db, clock = () => new Date() }) {
  const ads = db.collection(ADS);
  const assets = db.collection(FILE_ASSETS);
  const profiles = db.collection(CUSTOMER_PROFILES);
  const addresses = db.collection(CUSTOMER_ADDRESSES);
  const products = db.collection(PRODUCTS);
  const coupons = db.collection(COUPONS);
  const geo = db.collection(GEO_NODES);

  const audit = (action, ad, before, after, actor, { ip, requestId }, session, reason = null) =>
    appendAuditEvent(
      db,
      {
        actorUserId: String(actor.id),
        actorRole: actor.role,
        actorName: actor.fullName,
        action,
        module: 'ads',
        targetType: 'advertisement',
        targetId: String(ad._id),
        before,
        after,
        ip: ip ?? null,
        requestId,
        reason,
      },
      { session, clock },
    );
  const light = (a) => ({ status: a.status, version: a.version, startsAt: iso(a.startsAt) ?? null, endsAt: iso(a.endsAt) ?? null });
  const same = (body, expected) => {
    if (body.expectedVersion !== undefined && body.expectedVersion !== expected)
      throw validation([{ path: 'expectedVersion', message: 'DIFFERS_FROM_IF_MATCH' }]);
  };
  const reasonOf = (body) => {
    if (body.reason === undefined) return null;
    if (typeof body.reason !== 'string' || body.reason.trim().length < 3 || body.reason.length > 500)
      throw validation([{ path: 'reason', message: 'REASON_LENGTH' }]);
    return body.reason.trim();
  };

  async function imageOk(id, session) {
    return (await assets.countDocuments({ _id: id, purpose: 'AD_BANNER', status: 'AVAILABLE' }, { session, limit: 1 })) === 1;
  }

  // Every reason a banner cannot go live yet (D-0132). No date, image or destination is assumed.
  async function publishBlockers(a, now, session) {
    const e = [];
    const need = (cond, path, message) => {
      if (!cond) e.push({ path, message });
    };
    need(a.startsAt instanceof Date, 'startsAt', 'START_REQUIRED');
    need(a.endsAt instanceof Date, 'endsAt', 'END_REQUIRED');
    if (a.endsAt instanceof Date) need(a.endsAt > now, 'endsAt', 'END_IN_PAST');
    need(await imageOk(a.imageAssetId, session), 'imageAssetId', 'IMAGE_NOT_AVAILABLE');
    const { destinationType: kind, destinationId: dest } = a.cta;
    if (kind === 'INTERNAL_PAGE') need(typeof dest === 'string' && dest.length > 0, 'cta.destinationId', 'DESTINATION_REQUIRED');
    else {
      const o = oidOf(dest ?? '');
      need(o !== null, 'cta.destinationId', 'DESTINATION_REQUIRED');
      if (o && kind === 'OFFER')
        need(
          (await coupons.countDocuments({ _id: o, status: 'PUBLISHED' }, { session, limit: 1 })) === 1,
          'cta.destinationId',
          'OFFER_NOT_PUBLISHED',
        );
      if (o && kind === 'PRODUCT')
        need(
          (await products.countDocuments({ _id: o, status: 'PUBLISHED' }, { session, limit: 1 })) === 1,
          'cta.destinationId',
          'PRODUCT_NOT_PUBLISHED',
        );
    }
    const t = a.targeting;
    if ((t.customerIds ?? []).length)
      need(
        (await profiles.countDocuments({ userId: { $in: t.customerIds }, 'approval.status': 'APPROVED' }, { session })) ===
          t.customerIds.length,
        'targeting.customerIds',
        'CUSTOMER_NOT_APPROVED',
      );
    if ((t.pinCodeIds ?? []).length)
      need(
        (await geo.countDocuments({ _id: { $in: t.pinCodeIds }, type: 'PIN_CODE' }, { session })) === t.pinCodeIds.length,
        'targeting.pinCodeIds',
        'PIN_CODE_NOT_FOUND',
      );
    return e;
  }

  return Object.freeze({
    async list({ query = {} }) {
      const limit = parseLimit(query.limit);
      const now = clock();
      const f = {};
      if (query.status !== undefined) {
        const s = query.status;
        if (s === 'DRAFT' || s === 'PAUSED' || s === 'ARCHIVED') f.status = s;
        else if (s === 'SCHEDULED') Object.assign(f, { status: 'PUBLISHED', startsAt: { $gt: now } });
        else if (s === 'ACTIVE') Object.assign(f, { status: 'PUBLISHED', startsAt: { $lte: now }, endsAt: { $gt: now } });
        else if (s === 'EXPIRED') Object.assign(f, { status: 'PUBLISHED', endsAt: { $lte: now } });
        else throw validation([{ path: 'status', message: 'STATUS_NOT_VALID' }]);
      }
      if (query.cursor !== undefined) {
        const c = decodeCursor(query.cursor);
        f.$and = [{ $or: [{ createdAt: { $lt: c.t } }, { createdAt: c.t, _id: { $lt: c.i } }] }];
      }
      const rows = await ads
        .find(f)
        .sort({ createdAt: -1, _id: -1 })
        .limit(limit + 1)
        .toArray();
      const page = rows.slice(0, limit);
      return { items: page.map((a) => toAdResource(a, now)), nextCursor: rows.length > limit ? encodeCursor(page[page.length - 1]) : null };
    },

    async create({ body, actor, ip, requestId }) {
      const c = checkAd(body);
      if (c.error) throw validation([c.error]);
      if (!(await imageOk(c.value.imageAssetId))) throw validation([{ path: 'imageAssetId', message: 'IMAGE_NOT_AVAILABLE' }]);
      const at = clock();
      const doc = { ...c.value, status: 'DRAFT', createdBy: actorDoc(actor), publishedAt: null, version: 1, createdAt: at, updatedAt: at };
      await runInTransaction(client, async (session) => {
        const { insertedId } = await ads.insertOne(doc, { session });
        doc._id = insertedId;
        await audit('AD_CREATED', doc, null, light(doc), actor, { ip, requestId }, session);
      });
      return { status: 201, data: toAdResource(doc, at), version: 1 };
    },

    async update({ id, body, expected, actor, ip, requestId }) {
      same(body, expected);
      const _id = oidOf(id);
      if (!_id) throw notFound();
      const c = checkAd(body);
      if (c.error) throw validation([c.error]);
      const done = await runInTransaction(client, async (session) => {
        const a = await ads.findOne({ _id }, { session });
        if (!a) throw notFound();
        if (a.version !== expected) throw stale();
        if (a.status === 'ARCHIVED') throw conflict('AD_NOT_EDITABLE', 'An archived advertisement cannot be changed.');
        const at = clock();
        if (a.status === 'DRAFT') {
          if (!(await imageOk(c.value.imageAssetId, session))) throw validation([{ path: 'imageAssetId', message: 'IMAGE_NOT_AVAILABLE' }]);
        } else {
          if (locked({ ...a, ...c.value, startsAt: a.startsAt }) !== locked(a))
            throw conflict(
              'AD_FIELDS_LOCKED',
              'A published advertisement can only have its end date changed. Create a new one for other changes.',
            );
          if (!c.value.endsAt) throw validation([{ path: 'endsAt', message: 'REQUIRED' }]);
          if (c.value.endsAt <= at) throw validation([{ path: 'endsAt', message: 'END_IN_PAST' }]);
          if (a.startsAt && c.value.endsAt <= a.startsAt) throw validation([{ path: 'endsAt', message: 'END_BEFORE_START' }]);
        }
        const next = await updateVersioned(
          ads,
          { _id },
          expected,
          { $set: a.status === 'DRAFT' ? c.value : { endsAt: c.value.endsAt } },
          { session, now: () => at },
        );
        await audit('AD_UPDATED', a, light(a), light(next), actor, { ip, requestId }, session);
        return next;
      });
      return { status: 200, data: toAdResource(done, clock()), version: done.version };
    },

    async publish({ id, body, expected, actor, ip, requestId }) {
      same(body, expected);
      if (body.publishAt !== undefined) throw validation([{ path: 'publishAt', message: 'USE_STARTS_AT' }]);
      if (body.publishNow !== undefined && typeof body.publishNow !== 'boolean')
        throw validation([{ path: 'publishNow', message: 'MUST_BE_TRUE_OR_FALSE' }]);
      const reason = reasonOf(body);
      const _id = oidOf(id);
      if (!_id) throw notFound();
      const done = await runInTransaction(client, async (session) => {
        const a = await ads.findOne({ _id }, { session });
        if (!a) throw notFound();
        if (a.version !== expected) throw stale();
        if (!['DRAFT', 'PAUSED'].includes(a.status))
          throw conflict('AD_NOT_PUBLISHABLE', 'Only a draft or a paused advertisement can be published.');
        const at = clock();
        const blockers = await publishBlockers(a, at, session);
        if (blockers.length)
          throw conflict('AD_NOT_READY', 'The advertisement is not complete. Fix the listed items and try again.', blockers);
        const next = await updateVersioned(
          ads,
          { _id },
          expected,
          { $set: { status: 'PUBLISHED', publishedAt: at } },
          { session, now: () => at },
        );
        await audit('AD_PUBLISHED', a, light(a), light(next), actor, { ip, requestId }, session, reason);
        return next;
      });
      return { status: 200, data: toAdResource(done, clock()), version: done.version };
    },

    async pause({ id, body, actor, ip, requestId }) {
      return this.move(
        'AD_PAUSED',
        'PAUSED',
        (a, at) => {
          if (a.status !== 'PUBLISHED' || statusOf(a, at) === 'EXPIRED')
            throw conflict('AD_NOT_RUNNING', 'Only a scheduled or live advertisement can be paused.');
        },
        { id, body, actor, ip, requestId },
      );
    },

    async archive({ id, body, actor, ip, requestId }) {
      return this.move(
        'AD_ARCHIVED',
        'ARCHIVED',
        (a) => {
          if (a.status === 'ARCHIVED') throw conflict('AD_ALREADY_ARCHIVED', 'This advertisement is already archived.');
        },
        { id, body, actor, ip, requestId },
      );
    },

    async move(action, to, check, { id, body, actor, ip, requestId }) {
      if (!Number.isInteger(body.expectedVersion) || body.expectedVersion < 1)
        throw validation([{ path: 'expectedVersion', message: 'VERSION_NOT_VALID' }]);
      const reason = reasonOf(body);
      const _id = oidOf(id);
      if (!_id) throw notFound();
      const done = await runInTransaction(client, async (session) => {
        const a = await ads.findOne({ _id }, { session });
        if (!a) throw notFound();
        if (a.version !== body.expectedVersion) throw stale();
        const at = clock();
        check(a, at);
        const next = await updateVersioned(ads, { _id }, a.version, { $set: { status: to } }, { session, now: () => at });
        await audit(action, a, light(a), light(next), actor, { ip, requestId }, session, reason);
        return next;
      });
      return { status: 200, data: toAdResource(done, clock()), version: done.version };
    },

    /** The one banner for this customer, or null. */
    async activeFor({ user }) {
      const now = clock();
      const profile = await profiles.findOne({ userId: user._id }, { projection: { customerTypes: 1 } });
      const types = profile?.customerTypes ?? [];
      const pins = (await addresses.distinct('pinCodeId', { customerUserId: user._id, isActive: true })).map(String);
      const live = await ads
        .find({ status: 'PUBLISHED', startsAt: { $lte: now }, endsAt: { $gt: now } })
        .sort({ startsAt: -1, _id: -1 })
        .limit(200)
        .toArray();
      let best = null;
      let bestScore = -1;
      for (const a of live) {
        const t = a.targeting ?? {};
        const ids = (t.customerIds ?? []).map(String);
        const p = (t.pinCodeIds ?? []).map(String);
        const ty = t.customerTypes ?? [];
        if (ids.length && !ids.includes(String(user._id))) continue;
        if (p.length && !p.some((x) => pins.includes(x))) continue;
        if (ty.length && !ty.some((x) => types.includes(x))) continue;
        const score = (ids.length ? 4 : 0) + (p.length ? 2 : 0) + (ty.length ? 1 : 0);
        if (score > bestScore) {
          best = a;
          bestScore = score;
        }
      }
      return best ? toAdResource(best, now, { forCustomer: true }) : null;
    },
  });
}
