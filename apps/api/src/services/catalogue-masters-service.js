// Units of measure, pricing classes and categories for staff (D-0111). Structure only: there is no price and no tax code here.
//
//  - Super Admin and General Manager write, Assistant Manager reads (the engine decides before any of this runs).
//  - Every change is compare-and-set on `version` (If-Match, or the version in the request body for the archive operations).
//  - A code never changes after it is created. A unit's conversion never changes either: a changed conversion would silently
//    change what every product using the unit means. Status moves only through publish and archive.
//  - A change to a published category waits as a draft until it is published, now or at a set time (PRD 9.4; D-0275). Every publish
//    is kept in the version history, and the Super Admin can bring an earlier version back.
//  - Nothing is deleted; "archive" and "inactive" keep the row.
import { Decimal128, ObjectId } from 'mongodb';
import { ApiError, catalogueRules as rules } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { CATEGORIES, PRICING_CLASSES, PRODUCTS, UNITS } from '../db/catalogue.js';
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
const conflict = (code, detail) => new ApiError(409, code, 'Not allowed', detail);
const PROBLEM_TEXT = Object.freeze({
  PARENT_NOT_PUBLISHED: 'Publish the parent category first.',
  TOO_DEEP: 'A sub-category cannot have its own sub-categories.',
  HAS_CHILDREN: 'A category with sub-categories cannot become a sub-category.',
});
const oidOf = (v) => (typeof v === 'string' && ObjectId.isValid(v) && String(new ObjectId(v)) === v ? new ObjectId(v) : null);
const iso = (d) => d.toISOString();

export const toUnitResource = (u) => ({
  id: String(u._id),
  code: u.code,
  name: u.name,
  ...(u.baseUnitCode ? { baseUnitCode: u.baseUnitCode, conversionFactor: u.conversionFactor.toString() } : {}),
  precision: u.precision,
  isActive: u.isActive,
  version: u.version,
});
export const toPricingClassResource = (c) => ({
  id: String(c._id),
  code: c.code,
  name: c.name,
  ...(c.description ? { description: c.description } : {}),
  status: c.status,
  version: c.version,
});
/** The fields of a category's content as the API shows them: the live fields, or a waiting or earlier version. */
export const categoryContentResource = (c) => ({
  name: c.name,
  ...(c.description ? { description: c.description } : {}),
  ...(c.parentId ? { parentId: String(c.parentId) } : {}),
  sortOrder: c.sortOrder,
});
/** `full` adds the whole waiting content (one record); a list carries only that something is waiting. */
export const toCategoryResource = (c, { full = false } = {}) => ({
  id: String(c._id),
  code: c.code,
  ...categoryContentResource(c),
  status: c.status,
  ...(c.publishedAt ? { publishedAt: iso(c.publishedAt) } : {}),
  version: c.version,
  ...waitingOf('category', c, full ? categoryContentResource : undefined),
});

export function createCatalogueMastersService({ client, db, clock = () => new Date() }) {
  const units = db.collection(UNITS);
  const classes = db.collection(PRICING_CLASSES);
  const categories = db.collection(CATEGORIES);
  const products = db.collection(PRODUCTS);

  const audit = (action, targetType, id, before, after, actor, reason, { ip, requestId }, session) =>
    appendAuditEvent(
      db,
      {
        actorUserId: String(actor.id),
        actorRole: actor.role,
        actorName: actor.fullName,
        action,
        module: 'catalogue',
        targetType,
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
  const duplicate = (err) => {
    if (err?.code === 11000) throw conflict('CODE_IN_USE', 'That code is already used.');
    throw err;
  };

  async function page(collection, filter, query, map) {
    const limit = parseLimit(query.limit);
    if (query.cursor !== undefined) {
      const c = decodeCursor(query.cursor);
      filter.$and = [{ $or: [{ createdAt: { $gt: c.t } }, { createdAt: c.t, _id: { $gt: c.i } }] }];
    }
    const rows = await collection
      .find(filter)
      .sort({ createdAt: 1, _id: 1 })
      .limit(limit + 1)
      .toArray();
    const more = rows.length > limit;
    const shown = more ? rows.slice(0, limit) : rows;
    return { items: shown.map(map), nextCursor: more ? encodeCursor(shown[shown.length - 1]) : null };
  }
  const one = async (collection, id, session) => {
    const _id = oidOf(id);
    const row = _id ? await collection.findOne({ _id }, { session }) : null;
    if (!row) throw notFound();
    return row;
  };
  const answer = (row) => ({ status: 200, data: toCategoryResource(row, { full: true }), version: row.version });
  const save = (stored, expected, set, session) =>
    updateVersioned(categories, { _id: stored._id }, expected, { $set: set }, { session, now: clock });

  // Saving a change to a published category: it waits, unless it is back to what is live. A change to what is waiting withdraws a
  // set time; saving with nothing changed leaves the time as it was.
  async function hold({ stored, expected, before, after, action, actor, reason, restoredFrom = null, meta }, session) {
    const fields = changedFields('category', before, after);
    const waiting = sameContent('category', contentOf('category', stored), after)
      ? null
      : { content: after, at: clock(), by: actorDoc(actor), restoredFrom };
    const updated = await save(
      stored,
      expected,
      fields.length > 0 ? { pending: waiting, schedule: null, scheduleProblems: null } : {},
      session,
    );
    await audit(
      action,
      'category',
      stored._id,
      auditValues('category', before, fields),
      { ...auditValues('category', after, fields), ...(restoredFrom ? { restoredFrom } : {}) },
      actor,
      reason,
      meta,
      session,
    );
    return answer(updated);
  }

  // A draft that is edited directly.
  async function edit({ stored, expected, after, action, actor, reason, restoredFrom = null, meta }, session) {
    const before = contentOf('category', stored);
    const fields = changedFields('category', before, after);
    const set = fields.length > 0 ? { ...after, schedule: null, scheduleProblems: null } : after;
    const updated = await save(stored, expected, set, session);
    await audit(
      action,
      'category',
      stored._id,
      auditValues('category', before, fields),
      { ...auditValues('category', after, fields), ...(restoredFrom ? { restoredFrom } : {}) },
      actor,
      reason,
      meta,
      session,
    );
    return answer(updated);
  }

  // What stops this content of this category going live: its parent must be published and leave it two levels deep at most.
  async function publishProblem(stored, content, session) {
    if (!content.parentId) return null;
    const parent = await categories.findOne({ _id: content.parentId }, { session });
    if (!parent || parent.status !== 'PUBLISHED') return 'PARENT_NOT_PUBLISHED';
    if (parent.parentId) return 'TOO_DEEP';
    if (String(content.parentId) !== String(stored.parentId ?? '')) {
      const kids = await categories.countDocuments(
        { $or: [{ parentId: stored._id }, { 'pending.content.parentId': stored._id }], status: { $ne: 'INACTIVE' } },
        { session },
      );
      if (kids > 0) return 'HAS_CHILDREN';
    }
    return null;
  }

  // Makes the content live: the draft of a new category, or what was waiting on a published one. Records the version.
  async function goLive({ stored, expected, actor, via, reason, meta }, session) {
    const at = clock();
    const waiting = stored.status === 'PUBLISHED' ? stored.pending : null;
    const content = waiting ? waiting.content : contentOf('category', stored);
    await keepLive(db, 'category', stored, at, session);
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
        type: 'category',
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
    const live = contentOf('category', stored);
    const fields = waiting ? changedFields('category', live, content) : [];
    await audit(
      'catalogue.category.publish',
      'category',
      stored._id,
      { status: stored.status, ...auditValues('category', live, fields) },
      { status: 'PUBLISHED', ...auditValues('category', content, fields), publishedVia: via },
      actor,
      reason,
      meta,
      session,
    );
    return updated;
  }

  return Object.freeze({
    // ---- units ---------------------------------------------------------------------------------------------------------------
    async listUnits({ query = {} }) {
      const filter = {};
      if (query.status !== undefined) {
        if (!['ACTIVE', 'INACTIVE'].includes(query.status)) throw validation([{ path: 'status', message: 'STATUS_NOT_VALID' }]);
        filter.isActive = query.status === 'ACTIVE';
      }
      return page(units, filter, query, toUnitResource);
    },

    async createUnit({ body, actor, ip, requestId }) {
      const v = checked(rules.checkUnit(body));
      return runInTransaction(client, async (session) => {
        if (v.baseUnitCode) {
          const base = await units.findOne({ code: v.baseUnitCode }, { session });
          if (!base || !base.isActive) throw validation([{ path: 'baseUnitCode', message: 'BASE_UNIT_NOT_FOUND' }]);
          if (base.baseUnitCode) throw validation([{ path: 'baseUnitCode', message: 'BASE_MUST_BE_A_BASE_UNIT' }]);
        }
        const at = clock();
        const doc = {
          code: v.code,
          name: v.name,
          baseUnitCode: v.baseUnitCode,
          conversionFactor: v.conversionFactor === null ? null : Decimal128.fromString(v.conversionFactor),
          precision: v.precision,
          isActive: v.isActive ?? true,
          version: 1,
          createdAt: at,
          updatedAt: at,
        };
        try {
          doc._id = (await units.insertOne(doc, { session })).insertedId;
        } catch (err) {
          duplicate(err);
        }
        await audit(
          'catalogue.unit.create',
          'unit',
          doc._id,
          null,
          { code: doc.code, isActive: doc.isActive },
          actor,
          null,
          { ip, requestId },
          session,
        );
        return { status: 200, data: toUnitResource(doc), version: 1 };
      });
    },

    async updateUnit({ id, body, expected, actor, ip, requestId }) {
      const v = checked(rules.checkUnit(body));
      return runInTransaction(client, async (session) => {
        const stored = await one(units, id, session);
        const storedView = { ...stored, conversionFactor: stored.conversionFactor?.toString() ?? null };
        const problem = rules.unitEditProblem(storedView, v);
        if (problem) throw validation([{ path: 'code', message: problem }]);
        const set = { name: v.name, precision: v.precision };
        if (v.isActive !== undefined) set.isActive = v.isActive;
        // A unit that a live product sells in cannot be switched off under it.
        if (v.isActive === false && stored.isActive) {
          const using = await products.countDocuments(
            { $or: [{ unitId: stored._id }, { 'pending.content.unitId': stored._id }], status: { $ne: 'ARCHIVED' } },
            { session },
          );
          if (using > 0) throw conflict('UNIT_IN_USE', 'Products that are not archived use this unit.');
        }
        const updated = await updateVersioned(units, { _id: stored._id }, expected, { $set: set }, { session, now: clock });
        await audit(
          'catalogue.unit.update',
          'unit',
          stored._id,
          { precision: stored.precision, isActive: stored.isActive },
          { precision: updated.precision, isActive: updated.isActive },
          actor,
          null,
          { ip, requestId },
          session,
        );
        return { status: 200, data: toUnitResource(updated), version: updated.version };
      });
    },

    // ---- pricing classes -----------------------------------------------------------------------------------------------------
    async listPricingClasses({ query = {} }) {
      return page(classes, {}, query, toPricingClassResource);
    },

    async createPricingClass({ body, actor, ip, requestId }) {
      const v = checked(rules.checkPricingClass(body));
      const at = clock();
      return runInTransaction(client, async (session) => {
        const doc = { ...v, version: 1, createdAt: at, updatedAt: at };
        try {
          doc._id = (await classes.insertOne(doc, { session })).insertedId;
        } catch (err) {
          duplicate(err);
        }
        await audit(
          'catalogue.pricingClass.create',
          'pricingClass',
          doc._id,
          null,
          { code: doc.code, status: doc.status },
          actor,
          null,
          { ip, requestId },
          session,
        );
        return { status: 200, data: toPricingClassResource(doc), version: 1 };
      });
    },

    async updatePricingClass({ id, body, expected, actor, ip, requestId }) {
      const v = checked(rules.checkPricingClass(body));
      sameVersion(body, expected);
      return runInTransaction(client, async (session) => {
        const stored = await one(classes, id, session);
        if (stored.code !== v.code) throw validation([{ path: 'code', message: 'CODE_IS_FIXED' }]);
        const set = { name: v.name, status: v.status, description: v.description ?? null };
        const updated = await updateVersioned(classes, { _id: stored._id }, expected, { $set: set }, { session, now: clock });
        await audit(
          'catalogue.pricingClass.update',
          'pricingClass',
          stored._id,
          { status: stored.status },
          { status: updated.status },
          actor,
          null,
          { ip, requestId },
          session,
        );
        return { status: 200, data: toPricingClassResource(updated), version: updated.version };
      });
    },

    // ---- categories ----------------------------------------------------------------------------------------------------------
    async listCategories({ query = {} }) {
      const filter = {};
      if (query.status !== undefined) {
        if (typeof query.status !== 'string' || !['DRAFT', 'PUBLISHED', 'INACTIVE'].includes(query.status))
          throw validation([{ path: 'status', message: 'STATUS_NOT_VALID' }]);
        filter.status = query.status;
      }
      return page(categories, filter, query, (c) => toCategoryResource(c));
    },

    async getCategory({ id }) {
      return answer(await one(categories, id));
    },

    async createCategory({ body, actor, ip, requestId }) {
      const v = checked(rules.checkCategory(body));
      if (v.isActive === false) throw validation([{ path: 'isActive', message: 'USE_PUBLISH_OR_ARCHIVE' }]);
      return runInTransaction(client, async (session) => {
        await parentProblem(v.parentId, null, session);
        const at = clock();
        const doc = {
          code: v.code,
          name: v.name,
          description: v.description ?? null,
          parentId: v.parentId ? new ObjectId(v.parentId) : null,
          sortOrder: v.sortOrder,
          status: 'DRAFT',
          publishedAt: null,
          version: 1,
          createdAt: at,
          updatedAt: at,
        };
        try {
          doc._id = (await categories.insertOne(doc, { session })).insertedId;
        } catch (err) {
          duplicate(err);
        }
        await audit(
          'catalogue.category.create',
          'category',
          doc._id,
          null,
          { code: doc.code, status: 'DRAFT' },
          actor,
          null,
          { ip, requestId },
          session,
        );
        return { status: 201, data: toCategoryResource(doc), version: 1 };
      });
    },

    async updateCategory({ id, body, expected, actor, ip, requestId }) {
      const v = checked(rules.checkCategory(body));
      sameVersion(body, expected);
      return runInTransaction(client, async (session) => {
        const stored = await one(categories, id, session);
        if (stored.code !== v.code) throw validation([{ path: 'code', message: 'CODE_IS_FIXED' }]);
        const activity = rules.categoryActivityProblem(stored.status, v.isActive);
        if (activity) throw validation([{ path: 'isActive', message: activity }]);
        const published = stored.status === 'PUBLISHED';
        const before = published && stored.pending ? stored.pending.content : contentOf('category', stored);
        const newParent = v.parentId ? new ObjectId(v.parentId) : null;
        if (String(newParent ?? '') !== String(before.parentId ?? '')) await parentProblem(v.parentId, stored, session);
        const after = { name: v.name, description: v.description ?? null, parentId: newParent, sortOrder: v.sortOrder };
        const meta = { ip, requestId };
        const change = { stored, expected, after, actor, meta };
        return published
          ? hold({ ...change, before, action: 'catalogue.category.draft' }, session)
          : edit({ ...change, action: 'catalogue.category.update' }, session);
      });
    },

    // Now, or at a set time. A published category needs something waiting.
    async publishCategory({ id, body, expected, actor, ip, requestId }) {
      const { at } = checked(rules.checkScheduledPublish(body, clock()));
      sameVersion(body, expected);
      return runInTransaction(client, async (session) => {
        const stored = await one(categories, id, session);
        const waiting = stored.status === 'PUBLISHED' ? stored.pending : null;
        if (stored.status === 'PUBLISHED' && !waiting) throw conflict('ALREADY_PUBLISHED', 'This category is already published.');
        const content = waiting ? waiting.content : contentOf('category', stored);
        const problem = await publishProblem(stored, content, session);
        if (problem) throw conflict(problem, PROBLEM_TEXT[problem]);
        const meta = { ip, requestId };
        if (!at) return answer(await goLive({ stored, expected, actor, via: 'NOW', reason: body.reason, meta }, session));
        const updated = await save(stored, expected, { schedule: { at, by: actorDoc(actor) }, scheduleProblems: null }, session);
        await audit(
          'catalogue.category.schedule',
          'category',
          stored._id,
          { scheduledPublishAt: stored.schedule ? iso(stored.schedule.at) : null },
          { scheduledPublishAt: iso(at) },
          actor,
          body.reason,
          meta,
          session,
        );
        return answer(updated);
      });
    },

    // Drop the set time, or the waiting changes (and the time with them).
    async discardCategory({ id, body, actor, ip, requestId }) {
      return runInTransaction(client, async (session) => {
        const stored = await one(categories, id, session);
        const meta = { ip, requestId };
        if (body.target === 'SCHEDULE') {
          if (!stored.schedule && !stored.scheduleProblems) throw conflict('NOTHING_SCHEDULED', 'No time is set for this category.');
          const updated = await save(stored, body.expectedVersion, { schedule: null, scheduleProblems: null }, session);
          await audit(
            'catalogue.category.unschedule',
            'category',
            stored._id,
            { scheduledPublishAt: stored.schedule ? iso(stored.schedule.at) : null },
            { scheduledPublishAt: null },
            actor,
            null,
            meta,
            session,
          );
          return answer(updated);
        }
        if (!stored.pending) throw conflict('NO_PENDING_CHANGES', 'There are no waiting changes to discard.');
        const live = contentOf('category', stored);
        const fields = changedFields('category', live, stored.pending.content);
        const updated = await save(stored, body.expectedVersion, { pending: null, schedule: null, scheduleProblems: null }, session);
        await audit(
          'catalogue.category.discard',
          'category',
          stored._id,
          auditValues('category', stored.pending.content, fields),
          auditValues('category', live, fields),
          actor,
          null,
          meta,
          session,
        );
        return answer(updated);
      });
    },

    async categoryHistory({ id, query = {} }) {
      const stored = await one(categories, id);
      return versionPage(db, 'category', stored, {
        limit: parseLimit(query.limit),
        cursor: query.cursor,
        present: categoryContentResource,
      });
    },

    // Super Admin: an earlier version becomes the waiting change of a published category, or the draft itself.
    async restoreCategory({ id, body, actor, ip, requestId }) {
      return runInTransaction(client, async (session) => {
        const stored = await one(categories, id, session);
        if (stored.status === 'INACTIVE') throw conflict('ALREADY_INACTIVE', 'An archived category cannot be edited.');
        const row = await findVersion(db, 'category', stored._id, body.versionNo, session);
        const published = stored.status === 'PUBLISHED';
        const before = published && stored.pending ? stored.pending.content : contentOf('category', stored);
        const after = row.content;
        if (sameContent('category', before, after)) throw conflict('NOTHING_TO_CHANGE', 'That version is what is already there.');
        if (String(after.parentId ?? '') !== String(before.parentId ?? ''))
          await parentProblem(after.parentId ? String(after.parentId) : null, stored, session);
        const change = {
          stored,
          expected: body.expectedVersion,
          after,
          action: 'catalogue.category.restore',
          actor,
          reason: body.reason,
          restoredFrom: row.number,
          meta: { ip, requestId },
        };
        return published ? hold({ ...change, before }, session) : edit(change, session);
      });
    },

    /** The worker: publishes one category whose set time has come, on the authority of the person who set it. */
    async publishCategoryDue({ id }) {
      return runInTransaction(client, async (session) => {
        const stored = await categories.findOne({ _id: id }, { session });
        if (!stored?.schedule || stored.schedule.at > clock()) return 'skipped';
        const at = clock();
        const meta = { ip: null, requestId: `job-schedule-${at.toISOString()}` };
        if (stored.status === 'INACTIVE' || (stored.status === 'PUBLISHED' && !stored.pending)) {
          await save(stored, stored.version, { schedule: null }, session);
          return 'skipped';
        }
        const actor = await scheduler(db, stored.schedule.by);
        const content = stored.status === 'PUBLISHED' ? stored.pending.content : contentOf('category', stored);
        const problem = actor ? await publishProblem(stored, content, session) : 'SCHEDULER_NOT_ALLOWED';
        if (problem) {
          await save(stored, stored.version, { schedule: null, scheduleProblems: { codes: [problem], at } }, session);
          await appendAuditEvent(
            db,
            {
              actorUserId: null,
              actorRole: 'SYSTEM',
              action: 'catalogue.category.scheduleFailed',
              module: 'catalogue',
              targetType: 'category',
              targetId: String(stored._id),
              before: { scheduledPublishAt: iso(stored.schedule.at), scheduledBy: stored.schedule.by.id },
              after: { codes: [problem] },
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

    async archiveCategory({ id, body, actor, ip, requestId }) {
      return runInTransaction(client, async (session) => {
        const stored = await one(categories, id, session);
        if (stored.status === 'INACTIVE') throw conflict('ALREADY_INACTIVE', 'This category is already inactive.');
        // A waiting change counts too: a category must not disappear under something that is about to go into it.
        const kids = await categories.countDocuments(
          { $or: [{ parentId: stored._id }, { 'pending.content.parentId': stored._id }], status: { $ne: 'INACTIVE' } },
          { session },
        );
        if (kids > 0) throw conflict('HAS_ACTIVE_CHILDREN', 'Archive or move the sub-categories first.');
        const using = await products.countDocuments(
          { $or: [{ categoryId: stored._id }, { 'pending.content.categoryId': stored._id }], status: { $ne: 'ARCHIVED' } },
          { session },
        );
        if (using > 0) throw conflict('CATEGORY_IN_USE', 'Products that are not archived are in this category.');
        await keepLive(db, 'category', stored, clock(), session);
        const updated = await save(
          stored,
          body.expectedVersion,
          { status: 'INACTIVE', pending: null, schedule: null, scheduleProblems: null },
          session,
        );
        await audit(
          'catalogue.category.archive',
          'category',
          stored._id,
          { status: stored.status },
          { status: 'INACTIVE' },
          actor,
          body.reason,
          { ip, requestId },
          session,
        );
        return answer(updated);
      });
    },
  });

  // The parent must exist, be a top-level category, not be inactive, and not be the category itself or one of its children.
  async function parentProblem(parentId, self, session) {
    if (!parentId) return;
    const pid = oidOf(parentId);
    const parent = pid ? await categories.findOne({ _id: pid }, { session }) : null;
    if (!parent || parent.status === 'INACTIVE') throw validation([{ path: 'parentId', message: 'PARENT_NOT_FOUND' }]);
    if (parent.parentId) throw validation([{ path: 'parentId', message: rules.depthProblem(2) }]);
    if (self) {
      if (String(parent._id) === String(self._id)) throw validation([{ path: 'parentId', message: 'NOT_ITSELF' }]);
      const kids = await categories.countDocuments(
        { $or: [{ parentId: self._id }, { 'pending.content.parentId': self._id }] },
        { session },
      );
      if (kids > 0) throw validation([{ path: 'parentId', message: 'HAS_CHILDREN' }]);
    }
  }
}
