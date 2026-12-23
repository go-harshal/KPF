// Products and variants for staff (D-0112): list, read, create, edit, variants, publish, unpublish, archive.
// Structure only: no price, no tax code and no GST rate is ever assumed. Publishing is blocked, with the reasons listed, until the
// owner's data is in (tax code and rate), the category is published, the unit is active and at least one customer type and one
// served PIN code are chosen. The product's resource has no GST-rate field in the contract, so the rate is stored but not shown.
//  - Super Admin and General Manager write, Assistant Manager reads (the engine decides before this runs).
//  - Every change is compare-and-set on `version` (If-Match, or the version in the body for variants, unpublish and archive).
//  - A change to a published product waits as a draft (`pending`) until it is published, now or at a set time (PRD 9.4; D-0275).
//    Customers go on seeing the live fields. A waiting change may never be one that could not be published. Every publish is kept
//    in the version history, and the Super Admin can bring an earlier version back. An archived product cannot be edited.
import { ObjectId } from 'mongodb';
import { ApiError, catalogueRules, productRules as rules } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { CATEGORIES, PRICE_RULES, PRODUCTS, UNITS } from '../db/catalogue.js';
import { runInTransaction } from '../db/transaction.js';
import { updateVersioned } from '../db/version.js';
import {
  actorDoc,
  auditValues,
  changedFields,
  contentOf,
  findVersion,
  keepLive,
  recordVersion,
  sameContent,
  scheduler,
  versionPage,
  waitingOf,
} from './catalogue-publishing.js';
import { decodeCursor, encodeCursor } from './onboarding-service.js';
import { parseLimit } from './session-service.js';

const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const validation = (errors) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', { meta: { errors } });
const conflict = (code, detail, meta) => new ApiError(409, code, 'Not allowed', detail, meta ? { meta } : undefined);
const oidOf = (v) => (typeof v === 'string' && ObjectId.isValid(v) && String(new ObjectId(v)) === v ? new ObjectId(v) : null);

/** The fields of a product's content as the API shows them: the live fields of a record, or a waiting or earlier version. */
export function productContentResource(p) {
  return {
    name: p.name,
    ...(p.description ? { description: p.description } : {}),
    ...(p.storageInstructions ? { storageInstructions: p.storageInstructions } : {}),
    ...(p.qualityInformation ? { qualityInformation: p.qualityInformation } : {}),
    categoryId: String(p.categoryId),
    unitId: String(p.unitId),
    unitCode: p.unitCode,
    variants: p.variants.map((v) => ({
      id: String(v._id),
      code: v.code,
      name: v.name,
      ...(v.attributes && Object.keys(v.attributes).length > 0 ? { attributes: v.attributes } : {}),
      ...(v.attributesHi && Object.keys(v.attributesHi).length > 0 ? { attributesHi: v.attributesHi } : {}),
      unitCode: p.unitCode,
      isActive: v.isActive !== false,
    })),
    visibility: p.visibility,
    orderable: p.orderable !== false,
    serviceability: { pinCodeIds: p.serviceability.pinCodeIds.map(String), customerTypes: [...p.serviceability.customerTypes] },
    imageAssetIds: p.imageAssetIds.map(String),
    ...(p.taxCode ? { taxCode: p.taxCode } : {}),
    ...(p.gstRateBps !== null && p.gstRateBps !== undefined ? { gstRateBps: p.gstRateBps } : {}),
  };
}

/** `full` adds the whole waiting content (one record); a list carries only that something is waiting. */
export function toProductResource(p, { full = false } = {}) {
  return {
    id: String(p._id),
    sku: p.sku,
    ...productContentResource(p),
    status: p.status,
    ...(p.publishedAt ? { publishedAt: p.publishedAt.toISOString() } : {}),
    version: p.version,
    ...waitingOf('product', p, full ? productContentResource : undefined),
  };
}

// A variant made since that version is kept, switched off: prices and past orders name it, so none is ever removed.
const restoredVariants = (old, current) => [
  ...old.map((v) => ({ ...v })),
  ...current.filter((c) => !old.some((o) => String(o._id) === String(c._id))).map((c) => ({ ...c, isActive: false })),
];

export function createProductService({ client, db, clock = () => new Date() }) {
  const products = db.collection(PRODUCTS);
  const categories = db.collection(CATEGORIES);
  const units = db.collection(UNITS);
  const geo = db.collection('geoNodes');
  const assets = db.collection('fileAssets');

  const audit = (action, id, before, after, actor, reason, { ip, requestId }, session) =>
    appendAuditEvent(
      db,
      {
        actorUserId: String(actor.id),
        actorRole: actor.role,
        actorName: actor.fullName,
        action,
        module: 'catalogue',
        targetType: 'product',
        targetId: String(id),
        before,
        after,
        ip: ip ?? null,
        requestId,
        reason: reason ?? null,
      },
      { session, clock },
    );
  const checked = (c) => {
    if (!c.ok) throw validation([{ path: c.field, message: c.reason }]);
    return c.value;
  };
  const sameVersion = (body, expected) => {
    if (body.expectedVersion !== undefined && body.expectedVersion !== expected)
      throw validation([{ path: 'expectedVersion', message: 'DIFFERS_FROM_IF_MATCH' }]);
  };
  const one = async (id, session) => {
    const _id = oidOf(id);
    const row = _id ? await products.findOne({ _id }, { session }) : null;
    if (!row) throw notFound();
    return row;
  };
  const answer = (row) => ({ status: 200, data: toProductResource(row, { full: true }), version: row.version });
  const save = (stored, expected, set, session) =>
    updateVersioned(products, { _id: stored._id }, expected, { $set: set }, { session, now: clock });
  const blocked = (problems, detail = 'This product cannot be published yet.') =>
    conflict('PUBLISH_BLOCKED', detail, { errors: problems.map((m) => ({ path: 'product', message: m })) });

  // Why this content cannot go live now: what publishing needs, and whether what it points to is still usable.
  async function problemsOf(content, session) {
    const category = await categories.findOne({ _id: content.categoryId }, { session, projection: { status: 1 } });
    const unit = await units.findOne({ _id: content.unitId }, { session, projection: { isActive: 1 } });
    const problems = rules.publishProblems(content, {
      categoryStatus: category?.status ?? null,
      unitActive: unit?.isActive === true,
    });
    const pins = content.serviceability.pinCodeIds;
    if (pins.length > 0 && (await geo.countDocuments({ _id: { $in: pins }, type: 'PIN_CODE', active: true }, { session })) !== pins.length)
      problems.push('PIN_CODE_NOT_ACTIVE');
    const images = content.imageAssetIds;
    if (
      images.length > 0 &&
      (await assets.countDocuments({ _id: { $in: images }, purpose: 'PRODUCT_IMAGE', status: 'AVAILABLE' }, { session })) !== images.length
    )
      problems.push('IMAGE_NOT_AVAILABLE');
    return problems;
  }

  // Saving a change to a published product. It waits, unless it is back to what is live. A change to what is waiting withdraws a
  // set time, so that only what somebody chose to publish ever goes live; saving with nothing changed leaves the time as it was.
  async function hold({ stored, expected, before, after, action, actor, reason, restoredFrom = null, meta }, session) {
    const fields = changedFields('product', before, after);
    const waiting = sameContent('product', contentOf('product', stored), after)
      ? null
      : { content: after, at: clock(), by: actorDoc(actor), restoredFrom };
    const set = fields.length > 0 ? { pending: waiting, schedule: null, scheduleProblems: null } : {};
    const updated = await save(stored, expected, set, session);
    await audit(
      action,
      stored._id,
      auditValues('product', before, fields),
      { ...auditValues('product', after, fields), ...(restoredFrom ? { restoredFrom } : {}) },
      actor,
      reason,
      meta,
      session,
    );
    return answer(updated);
  }

  // A draft that is edited directly. A changed draft loses a set time for the same reason.
  async function edit({ stored, expected, after, action, actor, reason, restoredFrom = null, meta }, session) {
    const before = contentOf('product', stored);
    const fields = changedFields('product', before, after);
    const set = fields.length > 0 ? { ...after, schedule: null, scheduleProblems: null } : after;
    const updated = await save(stored, expected, set, session);
    await audit(
      action,
      stored._id,
      { ...snap(stored), changed: auditValues('product', before, fields) },
      { ...snap(updated), changed: auditValues('product', after, fields), ...(restoredFrom ? { restoredFrom } : {}) },
      actor,
      reason,
      meta,
      session,
    );
    return answer(updated);
  }

  // Makes the content live: the draft of a new product, or what was waiting on a published one. Records the version.
  async function goLive({ stored, expected, actor, via, reason, meta }, session) {
    const at = clock();
    const waiting = stored.status === 'PUBLISHED' ? stored.pending : null;
    const content = waiting ? waiting.content : contentOf('product', stored);
    await keepLive(db, 'product', stored, at, session);
    const set = {
      ...(waiting ? content : {}),
      status: 'PUBLISHED',
      publishedAt: at,
      pending: null,
      schedule: null,
      scheduleProblems: null,
    };
    const updated = await save(stored, expected, set, session);
    await recordVersion(
      db,
      {
        type: 'product',
        targetId: stored._id,
        content,
        publishedAt: at,
        publishedBy: actorDoc(actor),
        via,
        restoredFrom: waiting?.restoredFrom ?? null,
        at,
      },
      session,
    );
    const live = contentOf('product', stored);
    const fields = waiting ? changedFields('product', live, content) : [];
    await audit(
      'catalogue.product.publish',
      stored._id,
      { ...snap(stored), changed: auditValues('product', live, fields) },
      { ...snap(updated), changed: auditValues('product', content, fields), publishedVia: via },
      actor,
      reason,
      meta,
      session,
    );
    return updated;
  }

  // The category, unit, PIN codes and images a product names must exist and be usable. Returns the unit's code (copied in).
  async function linksOf(v, session) {
    const category = await categories.findOne({ _id: new ObjectId(v.categoryId) }, { session });
    if (!category || category.status === 'INACTIVE') throw validation([{ path: 'categoryId', message: 'CATEGORY_NOT_FOUND' }]);
    const unit = await units.findOne({ _id: new ObjectId(v.unitId) }, { session });
    if (!unit || !unit.isActive) throw validation([{ path: 'unitId', message: 'UNIT_NOT_FOUND' }]);
    const pins = v.serviceability.pinCodeIds;
    if (pins.length > 0) {
      const found = await geo.countDocuments(
        { _id: { $in: pins.map((p) => new ObjectId(p)) }, type: 'PIN_CODE', active: true },
        { session },
      );
      if (found !== pins.length) throw validation([{ path: 'serviceability.pinCodeIds', message: 'PIN_CODE_NOT_FOUND_OR_INACTIVE' }]);
    }
    if (v.imageAssetIds.length > 0) {
      const found = await assets.countDocuments(
        { _id: { $in: v.imageAssetIds.map((a) => new ObjectId(a)) }, purpose: 'PRODUCT_IMAGE', status: 'AVAILABLE' },
        { session },
      );
      if (found !== v.imageAssetIds.length) throw validation([{ path: 'imageAssetIds', message: 'IMAGE_NOT_AVAILABLE' }]);
    }
    return unit;
  }
  const fieldsOf = (v, unit) => ({
    name: v.name,
    description: v.description ?? null,
    storageInstructions: v.storageInstructions ?? null,
    qualityInformation: v.qualityInformation ?? null,
    categoryId: new ObjectId(v.categoryId),
    unitId: unit._id,
    unitCode: unit.code,
    visibility: v.visibility,
    ...(v.orderable === undefined ? {} : { orderable: v.orderable }),
    serviceability: { pinCodeIds: v.serviceability.pinCodeIds.map((p) => new ObjectId(p)), customerTypes: v.serviceability.customerTypes },
    imageAssetIds: v.imageAssetIds.map((a) => new ObjectId(a)),
    taxCode: v.taxCode ?? null,
    gstRateBps: v.gstRateBps ?? null,
  });
  const snap = (p) => ({ status: p.status, visibility: p.visibility, taxCodeSet: Boolean(p.taxCode), variants: p.variants.length });
  // Tax code and GST rate are configured by the Super Admin (PRD 10.6 and 25). Others edit products but must send back the tax
  // fields as they are: `current` is what they were (nothing for a new product).
  const keepsTax = (actor, v, current = {}) => {
    if (actor.role === 'SUPER_ADMIN') return;
    if ((v.taxCode ?? null) !== (current.taxCode ?? null) || (v.gstRateBps ?? null) !== (current.gstRateBps ?? null))
      throw new ApiError(403, 'TAX_NEEDS_SUPER_ADMIN', 'Not permitted', 'Only the Super Admin sets the tax code and the GST rate.');
  };
  const duplicate = (err) => {
    if (err?.code === 11000) throw conflict('SKU_IN_USE', 'That SKU is already used.');
    throw err;
  };

  async function lifecycle({ id, body, actor, ip, requestId, to, from, action }) {
    return runInTransaction(client, async (session) => {
      const stored = await one(id, session);
      if (!from.includes(stored.status)) throw conflict('STATUS_NOT_ALLOWED', `A ${stored.status} product cannot be moved this way.`);
      await keepLive(db, 'product', stored, clock(), session);
      // Taking a product down keeps the newest work: what was waiting becomes the draft. Archiving drops it.
      const keep = to === 'DRAFT' && stored.pending ? stored.pending.content : {};
      const set = { ...keep, status: to, pending: null, schedule: null, scheduleProblems: null };
      const updated = await save(stored, body.expected, set, session);
      await audit(action, stored._id, snap(stored), snap(updated), actor, body.reason, { ip, requestId }, session);
      return answer(updated);
    });
  }

  return Object.freeze({
    async list({ query = {} }) {
      const limit = parseLimit(query.limit);
      const filter = {};
      if (query.status !== undefined) {
        if (!['DRAFT', 'PUBLISHED', 'ARCHIVED'].includes(query.status)) throw validation([{ path: 'status', message: 'STATUS_NOT_VALID' }]);
        filter.status = query.status;
      }
      if (query.visibility !== undefined) {
        if (!['VISIBLE', 'HIDDEN'].includes(query.visibility)) throw validation([{ path: 'visibility', message: 'VISIBILITY_NOT_VALID' }]);
        filter.visibility = query.visibility;
      }
      if (query.categoryId !== undefined) {
        const c = oidOf(query.categoryId);
        if (!c) throw validation([{ path: 'categoryId', message: 'ID_NOT_VALID' }]);
        filter.categoryId = c;
      }
      if (query.cursor !== undefined) {
        const c = decodeCursor(query.cursor);
        filter.$and = [{ $or: [{ createdAt: { $gt: c.t } }, { createdAt: c.t, _id: { $gt: c.i } }] }];
      }
      const rows = await products
        .find(filter)
        .sort({ createdAt: 1, _id: 1 })
        .limit(limit + 1)
        .toArray();
      const more = rows.length > limit;
      const shown = more ? rows.slice(0, limit) : rows;
      return { items: shown.map((p) => toProductResource(p)), nextCursor: more ? encodeCursor(shown[shown.length - 1]) : null };
    },

    async get({ id }) {
      return answer(await one(id));
    },

    // `within(session)` lets a caller record something in the same transaction as the new product (the product import).
    async create({ body, actor, ip, requestId, within }) {
      const v = checked(rules.checkProduct(body));
      keepsTax(actor, v);
      return runInTransaction(client, async (session) => {
        const unit = await linksOf(v, session);
        const at = clock();
        const doc = {
          sku: v.sku,
          ...fieldsOf(v, unit),
          variants: (v.variantDefinitions ?? []).map((d) => ({ _id: new ObjectId(), ...d })),
          status: 'DRAFT',
          publishedAt: null,
          version: 1,
          createdAt: at,
          updatedAt: at,
        };
        try {
          doc._id = (await products.insertOne(doc, { session })).insertedId;
        } catch (err) {
          duplicate(err);
        }
        await audit('catalogue.product.create', doc._id, null, snap(doc), actor, null, { ip, requestId }, session);
        if (within) await within(session, doc._id);
        return { status: 201, data: toProductResource(doc), version: 1 };
      });
    },

    // Undoing a product import (D-0325): the product is removed only while it is exactly as the import left it and nothing uses it.
    // Otherwise the reason it is kept is returned as a code. The audit trail keeps what was removed.
    async removeUnused({ id, reason, actor, ip, requestId }) {
      return runInTransaction(client, async (session) => {
        const stored = await products.findOne({ _id: id }, { session });
        if (!stored) return null;
        if (stored.status !== 'DRAFT' || stored.publishedAt || stored.version !== 1) return 'KEPT_CHANGED_SINCE_IMPORT';
        for (const [name, filter] of [
          [PRICE_RULES, { productId: id }],
          ['inventoryBalances', { productId: id }],
          ['inventoryMovements', { productId: id }],
          ['coupons', { $or: [{ productIds: id }, { requiredProductIds: id }] }],
        ])
          if (await db.collection(name).findOne(filter, { session, projection: { _id: 1 } })) return 'KEPT_IN_USE';
        await products.deleteOne({ _id: id, version: 1 }, { session });
        await audit('catalogue.product.remove_imported', id, snap(stored), null, actor, reason, { ip, requestId }, session);
        return null;
      });
    },

    async update({ id, body, expected, actor, ip, requestId }) {
      const v = checked(rules.checkProduct(body));
      if (v.variantDefinitions !== undefined) throw validation([{ path: 'variantDefinitions', message: 'USE_VARIANTS_OPERATION' }]);
      sameVersion(body, expected);
      return runInTransaction(client, async (session) => {
        const stored = await one(id, session);
        if (stored.status === 'ARCHIVED') throw conflict('ARCHIVED', 'An archived product cannot be edited.');
        if (stored.sku !== v.sku) throw validation([{ path: 'sku', message: 'SKU_IS_FIXED' }]);
        keepsTax(actor, v, stored.pending?.content ?? contentOf('product', stored));
        const unit = await linksOf(v, session);
        const set = fieldsOf(v, unit);
        const meta = { ip, requestId };
        if (stored.status !== 'PUBLISHED') {
          const after = { ...contentOf('product', stored), ...set };
          return edit({ stored, expected, after, action: 'catalogue.product.update', actor, meta }, session);
        }
        const before = stored.pending?.content ?? contentOf('product', stored);
        const after = { ...before, ...set };
        const category = await categories.findOne({ _id: set.categoryId }, { session, projection: { status: 1 } });
        const problems = rules.publishProblems(after, { categoryStatus: category?.status ?? null, unitActive: true });
        if (problems.length > 0) throw blocked(problems, 'A published product must keep what publishing needs.');
        return hold({ stored, expected, before, after, action: 'catalogue.product.draft', actor, meta }, session);
      });
    },

    // POST /admin/catalogue/products/{id}/variants: add new codes, update existing ones, never remove (deactivate instead).
    async variants({ id, body, actor, ip, requestId }) {
      if (!Number.isInteger(body.expectedVersion))
        throw new ApiError(428, 'PRECONDITION_REQUIRED', 'Precondition required', 'expectedVersion is required for this change.');
      const incoming = checked(rules.checkVariantList(body.variants));
      return runInTransaction(client, async (session) => {
        const stored = await one(id, session);
        if (stored.status === 'ARCHIVED') throw conflict('ARCHIVED', 'An archived product cannot be edited.');
        const published = stored.status === 'PUBLISHED';
        const before = published && stored.pending ? stored.pending.content : contentOf('product', stored);
        const merged = rules.mergeVariants(before.variants, incoming, () => new ObjectId());
        if (merged === null) throw validation([{ path: 'variants', message: 'VARIANT_COUNT' }]);
        if (published && merged.length > 0 && !merged.some((x) => x.isActive))
          throw conflict('PUBLISH_BLOCKED', 'A published product must keep one active variant.', {
            errors: [{ path: 'variants', message: 'NO_ACTIVE_VARIANT' }],
          });
        const change = {
          stored,
          expected: body.expectedVersion,
          after: { ...before, variants: merged },
          action: 'catalogue.product.variants',
          actor,
          meta: { ip, requestId },
        };
        return published ? hold({ ...change, before }, session) : edit(change, session);
      });
    },

    // POST .../publish: now, or at a set time. A published product needs something waiting.
    async publish({ id, body, expected, actor, ip, requestId }) {
      const { at } = checked(catalogueRules.checkScheduledPublish(body, clock()));
      sameVersion(body, expected);
      return runInTransaction(client, async (session) => {
        const stored = await one(id, session);
        const waiting = stored.status === 'PUBLISHED' ? stored.pending : null;
        if (stored.status !== 'DRAFT' && !waiting)
          throw conflict(
            'STATUS_NOT_ALLOWED',
            stored.status === 'PUBLISHED' ? 'Nothing is waiting to be published.' : `A ${stored.status} product cannot be moved this way.`,
          );
        const problems = await problemsOf(waiting ? waiting.content : contentOf('product', stored), session);
        if (problems.length > 0) throw blocked(problems);
        const meta = { ip, requestId };
        if (!at) return answer(await goLive({ stored, expected, actor, via: 'NOW', reason: body.reason, meta }, session));
        const updated = await save(stored, expected, { schedule: { at, by: actorDoc(actor) }, scheduleProblems: null }, session);
        await audit(
          'catalogue.product.schedule',
          stored._id,
          { scheduledPublishAt: stored.schedule?.at.toISOString() ?? null },
          { scheduledPublishAt: at.toISOString() },
          actor,
          body.reason,
          meta,
          session,
        );
        return answer(updated);
      });
    },

    // POST .../discard: drop the set time, or the waiting changes (and the time with them).
    async discard({ id, body, actor, ip, requestId }) {
      return runInTransaction(client, async (session) => {
        const stored = await one(id, session);
        const meta = { ip, requestId };
        if (body.target === 'SCHEDULE') {
          if (!stored.schedule && !stored.scheduleProblems) throw conflict('NOTHING_SCHEDULED', 'No time is set for this product.');
          const updated = await save(stored, body.expectedVersion, { schedule: null, scheduleProblems: null }, session);
          await audit(
            'catalogue.product.unschedule',
            stored._id,
            { scheduledPublishAt: stored.schedule?.at.toISOString() ?? null },
            { scheduledPublishAt: null },
            actor,
            null,
            meta,
            session,
          );
          return answer(updated);
        }
        if (!stored.pending) throw conflict('NO_PENDING_CHANGES', 'There are no waiting changes to discard.');
        const live = contentOf('product', stored);
        const fields = changedFields('product', live, stored.pending.content);
        const updated = await save(stored, body.expectedVersion, { pending: null, schedule: null, scheduleProblems: null }, session);
        await audit(
          'catalogue.product.discard',
          stored._id,
          auditValues('product', stored.pending.content, fields),
          auditValues('product', live, fields),
          actor,
          null,
          meta,
          session,
        );
        return answer(updated);
      });
    },

    async history({ id, query = {} }) {
      const stored = await one(id);
      return versionPage(db, 'product', stored, {
        limit: parseLimit(query.limit),
        cursor: query.cursor,
        present: productContentResource,
      });
    },

    // POST .../restore (Super Admin): an earlier version becomes the waiting change of a published product, or the draft itself.
    // Nothing goes live until it is published.
    async restore({ id, body, actor, ip, requestId }) {
      return runInTransaction(client, async (session) => {
        const stored = await one(id, session);
        if (stored.status === 'ARCHIVED') throw conflict('ARCHIVED', 'An archived product cannot be edited.');
        const row = await findVersion(db, 'product', stored._id, body.versionNo, session);
        const published = stored.status === 'PUBLISHED';
        const before = published && stored.pending ? stored.pending.content : contentOf('product', stored);
        const after = { ...row.content, variants: restoredVariants(row.content.variants, before.variants) };
        if (sameContent('product', before, after)) throw conflict('NOTHING_TO_CHANGE', 'That version is what is already there.');
        const change = {
          stored,
          expected: body.expectedVersion,
          after,
          action: 'catalogue.product.restore',
          actor,
          reason: body.reason,
          restoredFrom: row.number,
          meta: { ip, requestId },
        };
        return published ? hold({ ...change, before }, session) : edit(change, session);
      });
    },

    /** The worker: publishes one product whose set time has come, on the authority of the person who set it. */
    async publishDue({ id }) {
      return runInTransaction(client, async (session) => {
        const stored = await products.findOne({ _id: id }, { session });
        if (!stored?.schedule || stored.schedule.at > clock()) return 'skipped';
        const at = clock();
        const meta = { ip: null, requestId: `job-schedule-${at.toISOString()}` };
        if (stored.status === 'ARCHIVED' || (stored.status === 'PUBLISHED' && !stored.pending)) {
          await save(stored, stored.version, { schedule: null }, session);
          return 'skipped';
        }
        const actor = await scheduler(db, stored.schedule.by);
        const content = stored.status === 'PUBLISHED' ? stored.pending.content : contentOf('product', stored);
        const problems = actor ? await problemsOf(content, session) : ['SCHEDULER_NOT_ALLOWED'];
        if (problems.length > 0) {
          await save(stored, stored.version, { schedule: null, scheduleProblems: { codes: problems, at } }, session);
          await appendAuditEvent(
            db,
            {
              actorUserId: null,
              actorRole: 'SYSTEM',
              action: 'catalogue.product.scheduleFailed',
              module: 'catalogue',
              targetType: 'product',
              targetId: String(stored._id),
              before: { scheduledPublishAt: stored.schedule.at.toISOString(), scheduledBy: stored.schedule.by.id },
              after: { codes: problems },
              requestId: meta.requestId,
            },
            { session, clock },
          );
          return 'failed';
        }
        await goLive({ stored, expected: stored.version, actor, via: 'SCHEDULE', reason: null, meta }, session);
        return 'published';
      });
    },

    unpublish({ id, body, actor, ip, requestId }) {
      return lifecycle({
        id,
        body: { expected: body.expectedVersion, reason: body.reason },
        actor,
        ip,
        requestId,
        to: 'DRAFT',
        from: ['PUBLISHED'],
        action: 'catalogue.product.unpublish',
      });
    },
    archive({ id, body, actor, ip, requestId }) {
      return lifecycle({
        id,
        body: { expected: body.expectedVersion, reason: body.reason },
        actor,
        ip,
        requestId,
        to: 'ARCHIVED',
        from: ['DRAFT', 'PUBLISHED'],
        action: 'catalogue.product.archive',
      });
    },
  });
}
