// Price rules for staff (D-0113): list, create, edit, publish, and the price history. Structure only: no price, no tax value and no
// pricing class is assumed; every number is entered by a Super Admin or General Manager (owner ruling 2026-12-08, no second person).
//  - A rule is a DRAFT until published. A draft is fully editable; a PUBLISHED rule may change only its end date, so a price
//    change is a NEW rule that starts when the old one ends. The history keeps a full before/after copy of every change.
//  - Publishing is blocked, with every reason listed, unless the product still serves that PIN code and customer type, the variant and
//    class are usable, the product carries a GST rate, the start is not in the past and no other published rule overlaps.
//  - Writes for one product are serialised by a lock write on the product, so two publishes cannot both pass the overlap check.
import { ObjectId } from 'mongodb';
import { ApiError, catalogueRules, priceRuleRules as rules } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { executeIdempotent, requestHash } from '../db/idempotency.js';
import { PRICE_CLASS_DEFAULTS, PRICE_HISTORY, PRICE_RULES, PRICING_CLASSES, PRODUCTS } from '../db/catalogue.js';
import { runInTransaction } from '../db/transaction.js';
import { updateVersioned } from '../db/version.js';
import { decodeCursor, encodeCursor } from './onboarding-service.js';
import { parseLimit } from './session-service.js';

const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const validation = (errors) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', { meta: { errors } });
const conflict = (code, detail, errors) => new ApiError(409, code, 'Not allowed', detail, errors ? { meta: { errors } } : undefined);
const oidOf = (v) => (typeof v === 'string' && ObjectId.isValid(v) && String(new ObjectId(v)) === v ? new ObjectId(v) : null);

export function toPriceRuleResource(r, now) {
  return {
    id: String(r._id),
    productId: String(r.productId),
    ...(r.variantId ? { variantId: String(r.variantId) } : {}),
    customerType: r.customerType,
    pinCodeId: String(r.pinCodeId),
    ...(r.pricingClassId ? { pricingClassId: String(r.pricingClassId) } : {}),
    unitCode: r.unitCode,
    ...(r.unitPricePaise !== null ? { unitPricePaise: r.unitPricePaise } : {}),
    ...(r.quantitySlabs.length > 0
      ? {
          quantitySlabs: r.quantitySlabs.map((s) => ({
            minimumQuantity: s.minimumQuantity,
            ...(s.maximumQuantity !== null ? { maximumQuantity: s.maximumQuantity } : {}),
            unitPricePaise: s.unitPricePaise,
          })),
        }
      : {}),
    effectiveFrom: r.effectiveFrom.toISOString(),
    ...(r.effectiveTo ? { effectiveTo: r.effectiveTo.toISOString() } : {}),
    status: rules.statusOf(r, now),
    version: r.version,
  };
}

export const toDefaultResource = (d) => ({
  pinCodeId: String(d.pinCodeId),
  customerType: d.customerType,
  pricingClassId: String(d.pricingClassId),
  updatedAt: d.updatedAt.toISOString(),
});

export function createPriceRuleService({ client, db, clock = () => new Date() }) {
  const priceRules = db.collection(PRICE_RULES);
  const history = db.collection(PRICE_HISTORY);
  const products = db.collection(PRODUCTS);
  const classes = db.collection(PRICING_CLASSES);
  const defaults = db.collection(PRICE_CLASS_DEFAULTS);
  const geo = db.collection('geoNodes');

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
    const row = _id ? await priceRules.findOne({ _id }, { session }) : null;
    if (!row) throw notFound();
    return row;
  };
  const lockProduct = (productId, session) => products.updateOne({ _id: productId }, { $set: { priceLockAt: clock() } }, { session });
  const light = (r) => ({
    state: r.state,
    unitPricePaise: r.unitPricePaise,
    slabs: r.quantitySlabs.length,
    effectiveFrom: r.effectiveFrom.toISOString(),
    effectiveTo: r.effectiveTo ? r.effectiveTo.toISOString() : null,
  });
  const record = async (action, before, after, actor, reason, { requestId }, session) => {
    const at = clock();
    await history.insertOne(
      {
        ruleId: after._id,
        productId: after.productId,
        action,
        before,
        after,
        changedBy: actor.id,
        changedAt: at,
        effectiveAt: after.effectiveFrom,
        reason: reason ?? null,
        requestId,
      },
      { session },
    );
  };
  const audit = (action, rule, before, actor, reason, { ip, requestId }, session) =>
    appendAuditEvent(
      db,
      {
        actorUserId: String(actor.id),
        actorRole: actor.role,
        actorName: actor.fullName,
        action,
        module: 'pricing',
        targetType: 'priceRule',
        targetId: String(rule._id),
        before: before ? light(before) : null,
        after: light(rule),
        ip: ip ?? null,
        requestId,
        reason: reason ?? null,
      },
      { session, clock },
    );

  // The product, variant, unit, PIN code, customer type and class a rule names must fit together. Returns the product.
  async function linksOf(v, session) {
    const product = await products.findOne({ _id: new ObjectId(v.productId) }, { session });
    if (!product || product.status === 'ARCHIVED') throw validation([{ path: 'productId', message: 'PRODUCT_NOT_FOUND' }]);
    if (v.unitCode !== product.unitCode) throw validation([{ path: 'unitCode', message: 'UNIT_DIFFERS_FROM_PRODUCT' }]);
    if (v.variantId !== null) {
      const variant = product.variants.find((x) => String(x._id) === v.variantId);
      if (!variant || !variant.isActive) throw validation([{ path: 'variantId', message: 'VARIANT_NOT_FOUND_OR_INACTIVE' }]);
    }
    if (!product.serviceability.pinCodeIds.some((p) => String(p) === v.pinCodeId))
      throw validation([{ path: 'pinCodeId', message: 'PRODUCT_DOES_NOT_SERVE_THIS_PIN_CODE' }]);
    if (!product.serviceability.customerTypes.includes(v.customerType))
      throw validation([{ path: 'customerType', message: 'PRODUCT_DOES_NOT_SERVE_THIS_CUSTOMER_TYPE' }]);
    if (v.pricingClassId !== null) {
      const cls = await classes.findOne({ _id: new ObjectId(v.pricingClassId) }, { session });
      if (!cls || cls.status !== 'ACTIVE') throw validation([{ path: 'pricingClassId', message: 'PRICING_CLASS_NOT_FOUND_OR_INACTIVE' }]);
    }
    return product;
  }
  const fieldsOf = (v, product) => ({
    productId: new ObjectId(v.productId),
    variantId: v.variantId ? new ObjectId(v.variantId) : null,
    customerType: v.customerType,
    pinCodeId: new ObjectId(v.pinCodeId),
    pricingClassId: v.pricingClassId ? new ObjectId(v.pricingClassId) : null,
    unitCode: v.unitCode,
    unitPricePaise: v.unitPricePaise,
    quantitySlabs: v.quantitySlabs,
    taxInclusive: true,
    gstRateBps: product.gstRateBps ?? null,
    effectiveFrom: v.effectiveFrom,
    effectiveTo: v.effectiveTo,
  });
  async function overlapping(rule, session) {
    const others = await priceRules
      .find(
        {
          _id: { $ne: rule._id },
          state: 'PUBLISHED',
          productId: rule.productId,
          variantId: rule.variantId,
          customerType: rule.customerType,
          pinCodeId: rule.pinCodeId,
          pricingClassId: rule.pricingClassId,
        },
        { session },
      )
      .toArray();
    return others.filter((o) => rules.windowsOverlap(rule.effectiveFrom, rule.effectiveTo, o.effectiveFrom, o.effectiveTo));
  }

  async function draftRule(v, actor, { ip, requestId }, session) {
    const product = await linksOf(v, session);
    await lockProduct(product._id, session);
    const at = clock();
    const doc = {
      ...fieldsOf(v, product),
      state: 'DRAFT',
      publishedAt: null,
      publishedBy: null,
      version: 1,
      createdBy: actor.id,
      createdAt: at,
      updatedAt: at,
    };
    doc._id = (await priceRules.insertOne(doc, { session })).insertedId;
    await record('CREATE', null, doc, actor, null, { requestId }, session);
    await audit('pricing.rule.create', doc, null, actor, null, { ip, requestId }, session);
    return doc;
  }

  async function publishRule(stored, expected, reason, actor, { ip, requestId }, session) {
    const now = clock();
    if (stored.state !== 'DRAFT') throw conflict('STATUS_NOT_ALLOWED', `A ${stored.state} rule cannot be published.`);
    await lockProduct(stored.productId, session);
    const problems = [];
    const product = await products.findOne({ _id: stored.productId }, { session });
    if (!product || product.status === 'ARCHIVED') problems.push('PRODUCT_NOT_AVAILABLE');
    else {
      if (!product.serviceability.pinCodeIds.some((p) => String(p) === String(stored.pinCodeId)))
        problems.push('PRODUCT_DOES_NOT_SERVE_THIS_PIN_CODE');
      if (!product.serviceability.customerTypes.includes(stored.customerType)) problems.push('PRODUCT_DOES_NOT_SERVE_THIS_CUSTOMER_TYPE');
      if (stored.unitCode !== product.unitCode) problems.push('UNIT_DIFFERS_FROM_PRODUCT');
      if (product.gstRateBps === null || product.gstRateBps === undefined) problems.push('GST_RATE_MISSING');
      if (stored.variantId && !product.variants.some((x) => String(x._id) === String(stored.variantId) && x.isActive))
        problems.push('VARIANT_NOT_ACTIVE');
    }
    if (stored.pricingClassId) {
      const cls = await classes.findOne({ _id: stored.pricingClassId }, { session, projection: { status: 1 } });
      if (!cls || cls.status !== 'ACTIVE') problems.push('PRICING_CLASS_NOT_ACTIVE');
    }
    if (stored.effectiveFrom < now) problems.push('EFFECTIVE_FROM_IN_PAST');
    if (stored.effectiveTo && stored.effectiveTo <= now) problems.push('ALREADY_ENDED');
    if (problems.length > 0)
      throw conflict(
        'PUBLISH_BLOCKED',
        'This price rule cannot be published yet.',
        problems.map((m) => ({ path: 'rule', message: m })),
      );
    const clash = await overlapping(stored, session);
    if (clash.length > 0)
      throw conflict(
        'PRICE_WINDOW_OVERLAP',
        'Another published rule already covers part of this time.',
        clash.map((o) => ({ path: 'rule', message: String(o._id) })),
      );
    const updated = await updateVersioned(
      priceRules,
      { _id: stored._id },
      expected,
      { $set: { state: 'PUBLISHED', publishedAt: now, publishedBy: actor.id, gstRateBps: product.gstRateBps } },
      { session, now: clock },
    );
    await record('PUBLISH', stored, updated, actor, reason, { requestId }, session);
    await audit('pricing.rule.publish', updated, stored, actor, reason, { ip, requestId }, session);
    return updated;
  }

  return Object.freeze({
    // GET /admin/pricing/class-defaults
    async listDefaults({ query = {} }) {
      const limit = parseLimit(query.limit);
      const filter = {};
      if (query.pinCodeId !== undefined) {
        const o = oidOf(query.pinCodeId);
        if (!o) throw validation([{ path: 'pinCodeId', message: 'ID_NOT_VALID' }]);
        filter.pinCodeId = o;
      }
      if (query.customerType !== undefined) {
        if (!rules.CUSTOMER_TYPES.includes(query.customerType))
          throw validation([{ path: 'customerType', message: 'CUSTOMER_TYPE_NOT_VALID' }]);
        filter.customerType = query.customerType;
      }
      if (query.cursor !== undefined) {
        const c = decodeCursor(query.cursor);
        filter.$and = [{ $or: [{ createdAt: { $gt: c.t } }, { createdAt: c.t, _id: { $gt: c.i } }] }];
      }
      const rows = await defaults
        .find(filter)
        .sort({ createdAt: 1, _id: 1 })
        .limit(limit + 1)
        .toArray();
      const more = rows.length > limit;
      const shown = more ? rows.slice(0, limit) : rows;
      return { items: shown.map(toDefaultResource), nextCursor: more ? encodeCursor(shown[shown.length - 1]) : null };
    },

    // PUT /admin/pricing/class-defaults: set (or, with no class, remove) the default for a customer type in a PIN code.
    async putDefault({ body, actor, ip, requestId }) {
      const pin = oidOf(body.pinCodeId);
      if (!pin) throw validation([{ path: 'pinCodeId', message: 'ID_NOT_VALID' }]);
      if (!rules.CUSTOMER_TYPES.includes(body.customerType))
        throw validation([{ path: 'customerType', message: 'CUSTOMER_TYPE_NOT_VALID' }]);
      const cls = body.pricingClassId === undefined ? null : oidOf(body.pricingClassId);
      if (body.pricingClassId !== undefined && !cls) throw validation([{ path: 'pricingClassId', message: 'ID_NOT_VALID' }]);
      return runInTransaction(client, async (session) => {
        if (!(await geo.findOne({ _id: pin, type: 'PIN_CODE', active: true }, { session, projection: { _id: 1 } })))
          throw validation([{ path: 'pinCodeId', message: 'PIN_CODE_NOT_FOUND_OR_INACTIVE' }]);
        if (cls) {
          const c = await classes.findOne({ _id: cls }, { session, projection: { status: 1 } });
          if (!c || c.status !== 'ACTIVE') throw validation([{ path: 'pricingClassId', message: 'PRICING_CLASS_NOT_FOUND_OR_INACTIVE' }]);
        }
        const key = { pinCodeId: pin, customerType: body.customerType };
        const before = await defaults.findOne(key, { session });
        const at = clock();
        let after = null;
        if (cls) {
          if (before && String(before.pricingClassId) === String(cls)) return { status: 200, data: toDefaultResource(before) };
          after = await defaults.findOneAndUpdate(
            key,
            { $set: { pricingClassId: cls, updatedAt: at }, $setOnInsert: { createdAt: at } },
            { session, upsert: true, returnDocument: 'after' },
          );
        } else if (before) {
          await defaults.deleteOne({ _id: before._id }, { session });
        } else return { status: 200, data: { pinCodeId: String(pin), customerType: body.customerType } };
        await appendAuditEvent(
          db,
          {
            actorUserId: String(actor.id),
            actorRole: actor.role,
            actorName: actor.fullName,
            action: 'pricing.class_default.set',
            module: 'pricing',
            targetType: 'priceClassDefault',
            targetId: `${pin}:${body.customerType}`,
            before: before ? { pricingClassId: String(before.pricingClassId) } : null,
            after: after ? { pricingClassId: String(after.pricingClassId) } : null,
            ip: ip ?? null,
            requestId,
            reason: null,
          },
          { session, clock },
        );
        return { status: 200, data: after ? toDefaultResource(after) : { pinCodeId: String(pin), customerType: body.customerType } };
      });
    },
    async list({ query = {} }) {
      const limit = parseLimit(query.limit);
      const filter = {};
      for (const f of ['productId', 'pinCodeId', 'pricingClassId']) {
        if (query[f] === undefined) continue;
        const o = oidOf(query[f]);
        if (!o) throw validation([{ path: f, message: 'ID_NOT_VALID' }]);
        filter[f] = o;
      }
      if (query.customerType !== undefined) {
        if (!rules.CUSTOMER_TYPES.includes(query.customerType))
          throw validation([{ path: 'customerType', message: 'CUSTOMER_TYPE_NOT_VALID' }]);
        filter.customerType = query.customerType;
      }
      if (query.cursor !== undefined) {
        const c = decodeCursor(query.cursor);
        filter.$and = [{ $or: [{ createdAt: { $gt: c.t } }, { createdAt: c.t, _id: { $gt: c.i } }] }];
      }
      const rows = await priceRules
        .find(filter)
        .sort({ createdAt: 1, _id: 1 })
        .limit(limit + 1)
        .toArray();
      const more = rows.length > limit;
      const shown = more ? rows.slice(0, limit) : rows;
      const now = clock();
      return { items: shown.map((r) => toPriceRuleResource(r, now)), nextCursor: more ? encodeCursor(shown[shown.length - 1]) : null };
    },

    // GET /admin/pricing/history: each entry is the rule as it stood after that change plus when, what, who and (for a publish) why
    // (contract draft.39).
    async history({ query = {} }) {
      const limit = parseLimit(query.limit);
      const filter = {};
      if (query.productId !== undefined) {
        const o = oidOf(query.productId);
        if (!o) throw validation([{ path: 'productId', message: 'ID_NOT_VALID' }]);
        filter.productId = o;
      }
      const range = {};
      for (const f of ['from', 'to']) {
        if (query[f] === undefined) continue;
        const d = new Date(query[f]);
        if (Number.isNaN(d.getTime())) throw validation([{ path: f, message: 'DATE_NOT_VALID' }]);
        range[f === 'from' ? '$gte' : '$lt'] = d;
      }
      if (Object.keys(range).length > 0) filter.changedAt = range;
      if (query.cursor !== undefined) {
        const c = decodeCursor(query.cursor);
        filter.$and = [{ $or: [{ changedAt: { $lt: c.t } }, { changedAt: c.t, _id: { $lt: c.i } }] }];
      }
      const rows = await history
        .find(filter)
        .sort({ changedAt: -1, _id: -1 })
        .limit(limit + 1)
        .toArray();
      const more = rows.length > limit;
      const shown = more ? rows.slice(0, limit) : rows;
      const last = shown[shown.length - 1];
      return {
        items: shown.map((h) => ({
          ...toPriceRuleResource(h.after, h.changedAt),
          changedAt: h.changedAt.toISOString(),
          changeAction: h.action,
          changedByUserId: String(h.changedBy),
          ...(h.reason ? { changeReason: h.reason } : {}),
        })),
        nextCursor: more ? encodeCursor({ createdAt: last.changedAt, _id: last._id }) : null,
      };
    },

    async create({ body, actor, ip, requestId }) {
      const v = checked(rules.checkPriceRule(body));
      return runInTransaction(client, async (session) => {
        const doc = await draftRule(v, actor, { ip, requestId }, session);
        return { status: 200, data: toPriceRuleResource(doc, doc.createdAt), version: 1 };
      });
    },

    async update({ id, body, expected, actor, ip, requestId }) {
      const v = checked(rules.checkPriceRule(body));
      sameVersion(body, expected);
      return runInTransaction(client, async (session) => {
        const stored = await one(id, session);
        const now = clock();
        if (stored.state === 'CANCELLED') throw conflict('RULE_CANCELLED', 'A cancelled rule cannot be edited.');
        const product = stored.state === 'DRAFT' ? await linksOf(v, session) : null;
        await lockProduct(stored.productId, session);
        let action = 'UPDATE';
        if (stored.state === 'PUBLISHED') {
          if (stored.effectiveTo && now >= stored.effectiveTo) throw conflict('RULE_EXPIRED', 'An expired rule cannot be edited.');
          if (!rules.onlyEndChanged(stored, v))
            throw conflict(
              'PRICE_CHANGE_NEEDS_NEW_RULE',
              'A published rule keeps its price. Create a new rule that starts when this one ends.',
            );
          if (v.effectiveTo !== null && v.effectiveTo <= now) throw validation([{ path: 'effectiveTo', message: 'END_IN_THE_PAST' }]);
          const clash = await overlapping({ ...stored, effectiveTo: v.effectiveTo }, session);
          if (clash.length > 0)
            throw conflict('PRICE_WINDOW_OVERLAP', 'Another published rule covers part of this time.', [
              { path: 'effectiveTo', message: String(clash[0]._id) },
            ]);
          action = 'END_DATE_CHANGE';
        }
        const set = stored.state === 'PUBLISHED' ? { effectiveTo: v.effectiveTo } : fieldsOf(v, product);
        const updated = await updateVersioned(priceRules, { _id: stored._id }, expected, { $set: set }, { session, now: clock });
        await record(action, stored, updated, actor, null, { requestId }, session);
        await audit(`pricing.rule.${action === 'UPDATE' ? 'update' : 'end'}`, updated, stored, actor, null, { ip, requestId }, session);
        return { status: 200, data: toPriceRuleResource(updated, now), version: updated.version };
      });
    },

    async publish({ id, body, expected, actor, ip, requestId }) {
      checked(catalogueRules.checkPublish(body));
      sameVersion(body, expected);
      return runInTransaction(client, async (session) => {
        const stored = await one(id, session);
        const updated = await publishRule(stored, expected, body.reason, actor, { ip, requestId }, session);
        return { status: 200, data: toPriceRuleResource(updated, updated.publishedAt), version: updated.version };
      });
    },

    // The price import (D-0254): what would stop this rule from being published, as a code, or null. Writes nothing.
    async importProblem(body) {
      const c = rules.checkPriceRule(body);
      if (!c.ok) return c.reason;
      let product;
      try {
        product = await linksOf(c.value);
      } catch (err) {
        if (err instanceof ApiError) return err.meta?.errors?.[0]?.message ?? err.code;
        throw err;
      }
      if (product.gstRateBps === null || product.gstRateBps === undefined) return 'GST_RATE_MISSING';
      const clash = await overlapping({ ...fieldsOf(c.value, product), _id: new ObjectId() });
      return clash.length > 0 ? 'PRICE_WINDOW_OVERLAP' : null;
    },

    // Undoing a price import (D-0325). A rule that has not started is cancelled; one in force is ended now. Orders already placed keep
    // the price they were given. Returns false when there was nothing left to stop.
    async withdraw({ ruleId, reason, actor, ip, requestId }) {
      return runInTransaction(client, async (session) => {
        const stored = await priceRules.findOne({ _id: ruleId }, { session });
        const now = clock();
        if (!stored || stored.state !== 'PUBLISHED' || (stored.effectiveTo && stored.effectiveTo <= now)) return false;
        await lockProduct(stored.productId, session);
        const future = stored.effectiveFrom > now;
        const updated = await updateVersioned(
          priceRules,
          { _id: stored._id },
          stored.version,
          { $set: future ? { state: 'CANCELLED' } : { effectiveTo: now } },
          { session, now: clock },
        );
        await record(future ? 'CANCEL' : 'END_DATE_CHANGE', stored, updated, actor, reason, { requestId }, session);
        await audit(`pricing.rule.${future ? 'cancel' : 'end'}`, updated, stored, actor, reason, { ip, requestId }, session);
        return true;
      });
    },

    // Creates and publishes one imported rule in ONE transaction, once per key: a retry never makes a second rule. With no start
    // date the price starts a minute after it is posted (a published rule may not start in the past).
    async importPublished({ spec, reason, key, actor, ip, requestId }) {
      return executeIdempotent(
        { client, db },
        { scope: `price_import:${actor.id}`, key, requestHash: requestHash({ operationId: 'price_import', body: spec }) },
        async (session) => {
          const effectiveFrom = spec.effectiveFrom ?? new Date(clock().getTime() + 60_000).toISOString();
          const v = checked(rules.checkPriceRule({ ...spec, effectiveFrom }));
          const draft = await draftRule(v, actor, { ip, requestId }, session);
          const done = await publishRule(draft, draft.version, reason, actor, { ip, requestId }, session);
          return { status: 200, body: { ruleId: String(done._id) } };
        },
        { clock },
      );
    },
  });
}
