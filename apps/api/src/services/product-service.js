// Products and variants for staff (D-0112): list, read, create, edit, variants, publish, unpublish, archive.
// Structure only: no price, no tax code and no GST rate is ever assumed. Publishing is blocked, with the reasons listed, until the
// owner's data is in (tax code and rate), the category is published, the unit is active and at least one customer type and one
// served PIN code are chosen. The product's resource has no GST-rate field in the contract, so the rate is stored but not shown.
//  - Super Admin and General Manager write, Assistant Manager reads (the engine decides before this runs).
//  - Every change is compare-and-set on `version` (If-Match, or the version in the body for variants, unpublish and archive).
//  - A published product may still be edited (no separate draft layer yet, D-0112), but never into a state that could not be
//    published. An archived product cannot be edited.
import { ObjectId } from 'mongodb';
import { ApiError, catalogueRules, productRules as rules } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { CATEGORIES, PRODUCTS, UNITS } from '../db/catalogue.js';
import { runInTransaction } from '../db/transaction.js';
import { updateVersioned } from '../db/version.js';
import { decodeCursor, encodeCursor } from './onboarding-service.js';
import { parseLimit } from './session-service.js';

const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const validation = (errors) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', { meta: { errors } });
const conflict = (code, detail, meta) => new ApiError(409, code, 'Not allowed', detail, meta ? { meta } : undefined);
const oidOf = (v) => (typeof v === 'string' && ObjectId.isValid(v) && String(new ObjectId(v)) === v ? new ObjectId(v) : null);

export function toProductResource(p) {
  return {
    id: String(p._id),
    sku: p.sku,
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
      unitCode: p.unitCode,
      isActive: v.isActive !== false,
    })),
    visibility: p.visibility,
    status: p.status,
    serviceability: { pinCodeIds: p.serviceability.pinCodeIds.map(String), customerTypes: [...p.serviceability.customerTypes] },
    imageAssetIds: p.imageAssetIds.map(String),
    ...(p.taxCode ? { taxCode: p.taxCode } : {}),
    ...(p.gstRateBps !== null && p.gstRateBps !== undefined ? { gstRateBps: p.gstRateBps } : {}),
    ...(p.publishedAt ? { publishedAt: p.publishedAt.toISOString() } : {}),
    version: p.version,
  };
}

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
  const contextOf = async (product, session) => {
    const category = await categories.findOne({ _id: product.categoryId }, { session, projection: { status: 1 } });
    const unit = await units.findOne({ _id: product.unitId }, { session, projection: { isActive: 1 } });
    return { categoryStatus: category?.status ?? null, unitActive: unit?.isActive === true };
  };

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
    serviceability: { pinCodeIds: v.serviceability.pinCodeIds.map((p) => new ObjectId(p)), customerTypes: v.serviceability.customerTypes },
    imageAssetIds: v.imageAssetIds.map((a) => new ObjectId(a)),
    taxCode: v.taxCode ?? null,
    gstRateBps: v.gstRateBps ?? null,
  });
  const snap = (p) => ({ status: p.status, visibility: p.visibility, taxCodeSet: Boolean(p.taxCode), variants: p.variants.length });
  const duplicate = (err) => {
    if (err?.code === 11000) throw conflict('SKU_IN_USE', 'That SKU is already used.');
    throw err;
  };

  async function lifecycle({ id, body, actor, ip, requestId, to, from, action, needsReady }) {
    return runInTransaction(client, async (session) => {
      const stored = await one(id, session);
      if (!from.includes(stored.status)) throw conflict('STATUS_NOT_ALLOWED', `A ${stored.status} product cannot be moved this way.`);
      if (needsReady) {
        const problems = rules.publishProblems(stored, await contextOf(stored, session));
        if (problems.length > 0)
          throw conflict('PUBLISH_BLOCKED', 'This product cannot be published yet.', {
            errors: problems.map((m) => ({ path: 'product', message: m })),
          });
      }
      const set = { status: to };
      if (to === 'PUBLISHED') set.publishedAt = clock();
      const updated = await updateVersioned(products, { _id: stored._id }, body.expected, { $set: set }, { session, now: clock });
      await audit(action, stored._id, snap(stored), snap(updated), actor, body.reason, { ip, requestId }, session);
      return { status: 200, data: toProductResource(updated), version: updated.version };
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
      return { items: shown.map(toProductResource), nextCursor: more ? encodeCursor(shown[shown.length - 1]) : null };
    },

    async get({ id }) {
      const p = await one(id);
      return { status: 200, data: toProductResource(p), version: p.version };
    },

    // `within(session)` lets a caller record something in the same transaction as the new product (the product import).
    async create({ body, actor, ip, requestId, within }) {
      const v = checked(rules.checkProduct(body));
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
        if (within) await within(session);
        return { status: 201, data: toProductResource(doc), version: 1 };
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
        const unit = await linksOf(v, session);
        const set = fieldsOf(v, unit);
        if (stored.status === 'PUBLISHED') {
          const after = { ...stored, ...set };
          const category = await categories.findOne({ _id: set.categoryId }, { session, projection: { status: 1 } });
          const problems = rules.publishProblems(after, { categoryStatus: category?.status ?? null, unitActive: true });
          if (problems.length > 0)
            throw conflict('PUBLISH_BLOCKED', 'A published product must keep what publishing needs.', {
              errors: problems.map((m) => ({ path: 'product', message: m })),
            });
        }
        const updated = await updateVersioned(products, { _id: stored._id }, expected, { $set: set }, { session, now: clock });
        await audit('catalogue.product.update', stored._id, snap(stored), snap(updated), actor, null, { ip, requestId }, session);
        return { status: 200, data: toProductResource(updated), version: updated.version };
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
        const merged = rules.mergeVariants(stored.variants, incoming, () => new ObjectId());
        if (merged === null) throw validation([{ path: 'variants', message: 'VARIANT_COUNT' }]);
        if (stored.status === 'PUBLISHED' && merged.length > 0 && !merged.some((x) => x.isActive))
          throw conflict('PUBLISH_BLOCKED', 'A published product must keep one active variant.', {
            errors: [{ path: 'variants', message: 'NO_ACTIVE_VARIANT' }],
          });
        const updated = await updateVersioned(
          products,
          { _id: stored._id },
          body.expectedVersion,
          { $set: { variants: merged } },
          { session, now: clock },
        );
        await audit('catalogue.product.variants', stored._id, snap(stored), snap(updated), actor, null, { ip, requestId }, session);
        return { status: 200, data: toProductResource(updated), version: updated.version };
      });
    },

    publish({ id, body, expected, actor, ip, requestId }) {
      checked(catalogueRules.checkPublish(body));
      sameVersion(body, expected);
      return lifecycle({
        id,
        body: { expected, reason: body.reason },
        actor,
        ip,
        requestId,
        to: 'PUBLISHED',
        from: ['DRAFT'],
        action: 'catalogue.product.publish',
        needsReady: true,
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
