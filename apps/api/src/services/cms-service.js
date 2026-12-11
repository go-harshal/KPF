// CMS content: read the published text, save a draft, publish (now or at a time), list versions, restore (D-0133; PRD 17.2, 9.4).
//  - Content is plain text in English and Hindi, never markup. English is required; Hindi may be empty while it is being translated,
//    and the public read then shows the English text (PRD 17.2) while the editor sees missingTranslation.
//  - A draft is not live. Publish copies the draft into a new version that is live from now or from a later time (publishAt); the
//    public read returns the newest version whose time has come. Restore copies an old version into a new one, live now. History is
//    never rewritten.
//  - Every change is checked against the document's version (If-Match / expectedVersion).
import { ObjectId } from 'mongodb';
import { ApiError } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { CMS_DOCUMENTS, CMS_KEY_PATTERN, CMS_VERSIONS, MAX_CMS_KEYS, MAX_CMS_TEXT } from '../db/cms.js';
import { runInTransaction } from '../db/transaction.js';
import { decodeCursor, encodeCursor } from './onboarding-service.js';
import { parseLimit } from './session-service.js';

export const CMS_READ_POLICY = Object.freeze({
  get_cms_key: Object.freeze({ limits: Object.freeze([Object.freeze({ key: 'ip', max: 600, windowSeconds: 60 })]), cooldownSeconds: 0 }),
});
const MAX_SCHEDULE_MS = 365 * 24 * 3600 * 1000;
const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const validation = (errors) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', { meta: { errors } });
const conflict = (code, detail) => new ApiError(409, code, 'Not allowed', detail);
const stale = () =>
  new ApiError(412, 'VERSION_MISMATCH', 'Record changed', 'This content was changed by someone else. Reload and try again.');
const oidOf = (v) => (typeof v === 'string' && ObjectId.isValid(v) && String(new ObjectId(v)) === v ? new ObjectId(v) : null);
const actorDoc = (a) => ({ id: String(a.id), role: a.role, fullName: a.fullName });
// Tab, line feed and printable text only: no other control characters.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const keyOk = (k) => typeof k === 'string' && CMS_KEY_PATTERN.test(k);

const resourceOf = (key, content, version, status, extra = {}) => ({
  key,
  content,
  version,
  status,
  ...(content.hi.trim() === '' ? { missingTranslation: true } : {}),
  ...extra,
});

function checkContent(c) {
  if (!c || typeof c !== 'object' || Array.isArray(c) || Object.keys(c).some((k) => !['en', 'hi'].includes(k)))
    return { path: 'content', message: 'BOTH_LANGUAGES_REQUIRED' };
  for (const l of ['en', 'hi']) {
    if (typeof c[l] !== 'string') return { path: `content.${l}`, message: 'MUST_BE_TEXT' };
    if (c[l].length > MAX_CMS_TEXT) return { path: `content.${l}`, message: 'TEXT_TOO_LONG' };
    if (CONTROL.test(c[l])) return { path: `content.${l}`, message: 'CONTROL_CHARACTERS' };
  }
  if (c.en.trim() === '') return { path: 'content.en', message: 'ENGLISH_REQUIRED' };
  return null;
}

export function createCmsService({ client, db, clock = () => new Date() }) {
  const docs = db.collection(CMS_DOCUMENTS);
  const versions = db.collection(CMS_VERSIONS);

  const audit = (action, key, before, after, actor, { ip, requestId }, session, reason = null) =>
    appendAuditEvent(
      db,
      {
        actorUserId: String(actor.id),
        actorRole: actor.role,
        actorName: actor.fullName,
        action,
        module: 'cms',
        targetType: 'cmsContent',
        targetId: key,
        before,
        after,
        ip: ip ?? null,
        requestId,
        reason,
      },
      { session, clock },
    );
  // The audit event names sizes and versions, not the text itself (the text is in the version rows, which never change).
  const sizes = (c) => (c ? { enLength: c.en.length, hiLength: c.hi.length } : null);
  const needKey = (key) => {
    if (!keyOk(key)) throw notFound();
  };

  return Object.freeze({
    /** Public: the newest published version whose time has come. Hindi falls back to English when empty. */
    async getPublished({ key }) {
      if (!keyOk(key)) throw notFound();
      const v = await versions
        .find({ key, effectiveAt: { $lte: clock() } })
        .sort({ effectiveAt: -1, number: -1 })
        .limit(1)
        .next();
      if (!v) throw notFound();
      return {
        status: 200,
        data: {
          key,
          content: { en: v.content.en, hi: v.content.hi.trim() === '' ? v.content.en : v.content.hi },
          version: v.number,
          status: 'PUBLISHED',
          publishedAt: v.effectiveAt.toISOString(),
          updatedAt: v.publishedAt.toISOString(),
          versionId: String(v._id),
        },
        version: v.number,
      };
    },

    async saveDraft({ key, body, actor, ip, requestId }) {
      needKey(key);
      const bad = checkContent(body.content);
      if (bad) throw validation([bad]);
      if (body.expectedVersion !== undefined && (!Number.isInteger(body.expectedVersion) || body.expectedVersion < 1))
        throw validation([{ path: 'expectedVersion', message: 'VERSION_NOT_VALID' }]);
      const done = await runInTransaction(client, async (session) => {
        const at = clock();
        const doc = await docs.findOne({ key }, { session });
        const draft = { content: { en: body.content.en, hi: body.content.hi }, updatedAt: at, updatedBy: actorDoc(actor) };
        if (!doc) {
          if (body.expectedVersion !== undefined) throw stale();
          if ((await docs.countDocuments({}, { session, limit: MAX_CMS_KEYS })) >= MAX_CMS_KEYS)
            throw conflict('CMS_KEY_LIMIT_REACHED', `At most ${MAX_CMS_KEYS} content keys can exist.`);
          const fresh = { key, draft, publishedCount: 0, version: 1, createdAt: at, updatedAt: at };
          await docs.insertOne(fresh, { session });
          await audit('CMS_DRAFT_SAVED', key, null, { version: 1, ...sizes(draft.content) }, actor, { ip, requestId }, session);
          return fresh;
        }
        if (body.expectedVersion === undefined) throw validation([{ path: 'expectedVersion', message: 'REQUIRED_FOR_EXISTING_KEY' }]);
        if (body.expectedVersion !== doc.version) throw stale();
        const next = await docs.findOneAndUpdate(
          { key, version: doc.version },
          { $set: { draft, updatedAt: at }, $inc: { version: 1 } },
          { session, returnDocument: 'after' },
        );
        if (!next) throw stale();
        await audit(
          'CMS_DRAFT_SAVED',
          key,
          { version: doc.version, ...sizes(doc.draft?.content) },
          { version: next.version, ...sizes(draft.content) },
          actor,
          { ip, requestId },
          session,
        );
        return next;
      });
      return {
        status: 200,
        data: resourceOf(key, done.draft.content, done.version, 'DRAFT', { updatedAt: done.draft.updatedAt.toISOString() }),
        version: done.version,
      };
    },

    async publish({ key, body, expected, actor, ip, requestId }) {
      needKey(key);
      if (body.expectedVersion !== undefined && body.expectedVersion !== expected)
        throw validation([{ path: 'expectedVersion', message: 'DIFFERS_FROM_IF_MATCH' }]);
      if (body.publishNow !== undefined && typeof body.publishNow !== 'boolean')
        throw validation([{ path: 'publishNow', message: 'MUST_BE_TRUE_OR_FALSE' }]);
      if (body.reason !== undefined && (typeof body.reason !== 'string' || body.reason.length > 500))
        throw validation([{ path: 'reason', message: 'REASON_LENGTH' }]);
      let effectiveAt = null;
      if (body.publishAt !== undefined) {
        if (body.publishNow === true) throw validation([{ path: 'publishAt', message: 'NOT_WITH_PUBLISH_NOW' }]);
        const d = typeof body.publishAt === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(body.publishAt) ? new Date(body.publishAt) : null;
        if (!d || Number.isNaN(d.getTime())) throw validation([{ path: 'publishAt', message: 'DATE_NOT_VALID' }]);
        effectiveAt = d;
      }
      const done = await runInTransaction(client, async (session) => {
        const doc = await docs.findOne({ key }, { session });
        if (!doc) throw notFound();
        if (doc.version !== expected) throw stale();
        if (!doc.draft) throw conflict('CMS_NO_DRAFT', 'There is no draft to publish. Save a draft first.');
        const at = clock();
        if (effectiveAt && (effectiveAt <= at || effectiveAt.getTime() - at.getTime() > MAX_SCHEDULE_MS))
          throw validation([{ path: 'publishAt', message: 'MUST_BE_IN_THE_NEXT_YEAR' }]);
        const number = doc.publishedCount + 1;
        const row = {
          key,
          number,
          content: doc.draft.content,
          effectiveAt: effectiveAt ?? at,
          publishedAt: at,
          publishedBy: actorDoc(actor),
          restoredFromId: null,
          createdAt: at,
        };
        const { insertedId } = await versions.insertOne(row, { session });
        const next = await docs.findOneAndUpdate(
          { key, version: doc.version },
          { $set: { draft: null, publishedCount: number, updatedAt: at }, $inc: { version: 1 } },
          { session, returnDocument: 'after' },
        );
        if (!next) throw stale();
        await audit(
          'CMS_PUBLISHED',
          key,
          { version: doc.version, publishedCount: doc.publishedCount },
          { version: next.version, versionNumber: number, effectiveAt: row.effectiveAt.toISOString(), ...sizes(row.content) },
          actor,
          { ip, requestId },
          session,
          body.reason ?? null,
        );
        return { next, row: { ...row, _id: insertedId } };
      });
      return {
        status: 200,
        data: resourceOf(key, done.row.content, done.next.version, 'PUBLISHED', {
          publishedAt: done.row.effectiveAt.toISOString(),
          updatedAt: done.row.publishedAt.toISOString(),
          versionId: String(done.row._id),
        }),
        version: done.next.version,
      };
    },

    /** The draft (first page only) and then the published versions, newest first. */
    async listVersions({ key, query = {} }) {
      needKey(key);
      const limit = parseLimit(query.limit);
      const doc = await docs.findOne({ key });
      if (!doc) throw notFound();
      const f = { key };
      if (query.cursor !== undefined) {
        const c = decodeCursor(query.cursor);
        f.$or = [{ publishedAt: { $lt: c.t } }, { publishedAt: c.t, _id: { $lt: c.i } }];
      }
      const rows = await versions
        .find(f)
        .sort({ publishedAt: -1, _id: -1 })
        .limit(limit + 1)
        .toArray();
      const page = rows.slice(0, limit);
      const items = page.map((v) =>
        resourceOf(key, v.content, v.number, 'PUBLISHED', {
          publishedAt: v.effectiveAt.toISOString(),
          updatedAt: v.publishedAt.toISOString(),
          versionId: String(v._id),
        }),
      );
      if (query.cursor === undefined && doc.draft)
        items.unshift(resourceOf(key, doc.draft.content, doc.version, 'DRAFT', { updatedAt: doc.draft.updatedAt.toISOString() }));
      return {
        items,
        nextCursor:
          rows.length > limit ? encodeCursor({ createdAt: page[page.length - 1].publishedAt, _id: page[page.length - 1]._id }) : null,
        // The version of the key itself (what If-Match and expectedVersion carry). Without it a key that has no draft has no
        // visible version, and nobody could save a new draft for it. The handler sends it in the ETag header.
        version: doc.version,
      };
    },

    async restore({ key, body, actor, ip, requestId }) {
      needKey(key);
      const versionId = oidOf(body.versionId);
      if (!versionId) throw validation([{ path: 'versionId', message: 'ID_NOT_VALID' }]);
      if (!Number.isInteger(body.expectedVersion) || body.expectedVersion < 1)
        throw validation([{ path: 'expectedVersion', message: 'VERSION_NOT_VALID' }]);
      if (body.reason !== undefined && (typeof body.reason !== 'string' || body.reason.trim().length < 3 || body.reason.length > 500))
        throw validation([{ path: 'reason', message: 'REASON_LENGTH' }]);
      const done = await runInTransaction(client, async (session) => {
        const doc = await docs.findOne({ key }, { session });
        if (!doc) throw notFound();
        if (doc.version !== body.expectedVersion) throw stale();
        const old = await versions.findOne({ _id: versionId, key }, { session });
        if (!old) throw validation([{ path: 'versionId', message: 'VERSION_NOT_FOUND' }]);
        const at = clock();
        const live = await versions
          .find({ key, effectiveAt: { $lte: at } }, { session })
          .sort({ effectiveAt: -1, number: -1 })
          .limit(1)
          .next();
        if (live && String(live._id) === String(old._id)) throw conflict('NOTHING_TO_CHANGE', 'This version is already the live one.');
        const number = doc.publishedCount + 1;
        const row = {
          key,
          number,
          content: old.content,
          effectiveAt: at,
          publishedAt: at,
          publishedBy: actorDoc(actor),
          restoredFromId: old._id,
          createdAt: at,
        };
        const { insertedId } = await versions.insertOne(row, { session });
        const next = await docs.findOneAndUpdate(
          { key, version: doc.version },
          { $set: { publishedCount: number, updatedAt: at }, $inc: { version: 1 } },
          { session, returnDocument: 'after' },
        );
        if (!next) throw stale();
        await audit(
          'CMS_RESTORED',
          key,
          { version: doc.version, liveVersionNumber: live?.number ?? null },
          { version: next.version, versionNumber: number, restoredFromNumber: old.number },
          actor,
          { ip, requestId },
          session,
          body.reason?.trim() ?? null,
        );
        return { next, row: { ...row, _id: insertedId } };
      });
      return {
        status: 200,
        data: resourceOf(key, done.row.content, done.next.version, 'PUBLISHED', {
          publishedAt: done.row.effectiveAt.toISOString(),
          updatedAt: done.row.publishedAt.toISOString(),
          versionId: String(done.row._id),
        }),
        version: done.next.version,
      };
    },
  });
}
