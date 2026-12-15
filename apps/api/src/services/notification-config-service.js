// Notification templates, routing and providers (D-0184; PRD 17.5, 6.6). Super Admin only (the engine decides who may call).
// Concurrency uses `expectedVersion` in the body, as the contract says. Every change writes an audit event.
// Nothing here sends a message: delivery is a separate piece that reads what is saved here.
import { ApiError } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { NOTIFICATION_CONFIG, NOTIFICATION_TEMPLATES } from '../db/notification-config.js';
import { CHANNELS, EVENTS, LANGUAGES, eventOf, templateProblems } from '../notifications/events.js';

const validation = (path, message) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', {
    meta: { errors: [{ path, message }] },
  });
const stale = () => new ApiError(412, 'VERSION_MISMATCH', 'Record changed', 'This was changed elsewhere. Reload and try again.');
const PROVIDER_CHANNELS = Object.freeze(['PUSH', 'EMAIL']);

const templateResource = (row) => ({
  key: row.key,
  channel: row.channel,
  language: row.language,
  ...(row.subject ? { subject: row.subject } : {}),
  body: row.body,
  placeholders: [...(eventOf(row.key)?.placeholders ?? [])],
  status: row.status,
  version: row.version,
  updatedAt: row.updatedAt.toISOString(),
});

/** The routing table with every event present: events nobody has set up yet are off and have no channel. */
export function fullRoutes(saved) {
  const byEvent = new Map((saved ?? []).map((r) => [r.event, r]));
  return EVENTS.map((e) => {
    const r = byEvent.get(e.key);
    return {
      event: e.key,
      channels: r ? [...r.channels].sort((a, b) => CHANNELS.indexOf(a) - CHANNELS.indexOf(b)) : [],
      enabled: r ? r.enabled : false,
    };
  });
}

/** Checks a routing request body. Returns the cleaned routes or throws a 422. */
export function cleanRoutes(routes) {
  if (!Array.isArray(routes) || routes.length > EVENTS.length) throw validation('routes', 'ROUTES_NOT_VALID');
  const seen = new Set();
  const out = [];
  routes.forEach((r, i) => {
    if (!eventOf(r?.event)) throw validation(`routes.${i}.event`, 'EVENT_UNKNOWN');
    if (seen.has(r.event)) throw validation(`routes.${i}.event`, 'EVENT_REPEATED');
    seen.add(r.event);
    if (typeof r.enabled !== 'boolean') throw validation(`routes.${i}.enabled`, 'MUST_BE_TRUE_OR_FALSE');
    if (!Array.isArray(r.channels) || r.channels.some((c) => !CHANNELS.includes(c)) || new Set(r.channels).size !== r.channels.length)
      throw validation(`routes.${i}.channels`, 'CHANNELS_NOT_VALID');
    if (r.enabled && r.channels.length === 0) throw validation(`routes.${i}.channels`, 'CHANNEL_REQUIRED_WHEN_ON');
    out.push({ event: r.event, channels: [...r.channels], enabled: r.enabled });
  });
  return fullRoutes(out);
}

export function createNotificationConfigService({ db, clock = () => new Date(), credentialsPresent = () => false }) {
  const templates = db.collection(NOTIFICATION_TEMPLATES);
  const config = db.collection(NOTIFICATION_CONFIG);
  const who = (actor) => ({ id: String(actor.id), role: actor.role, fullName: actor.fullName });
  const audit = (actor, action, targetId, before, after, ctx) =>
    appendAuditEvent(
      db,
      {
        actorUserId: who(actor).id,
        actorRole: actor.role,
        actorName: actor.fullName,
        action,
        module: 'notifications',
        targetType: 'notification_config',
        targetId,
        before,
        after,
        ip: ctx.ip ?? null,
        requestId: ctx.requestId,
      },
      { clock },
    );
  const slot = ({ key, channel, language }) => {
    if (!eventOf(key)) throw new ApiError(404, 'NOT_FOUND', 'Not found', 'There is no such notification event.');
    if (!CHANNELS.includes(channel)) throw new ApiError(404, 'NOT_FOUND', 'Not found', 'There is no such channel.');
    if (!LANGUAGES.includes(language)) throw new ApiError(404, 'NOT_FOUND', 'Not found', 'There is no such language.');
    return { key, channel, language };
  };

  return Object.freeze({
    async listTemplates() {
      const rows = await templates.find({}).sort({ key: 1, channel: 1, language: 1 }).toArray();
      return { items: rows.map(templateResource), nextCursor: null };
    },

    async saveTemplate({ actor, params, body, ip, requestId }) {
      const s = slot(params);
      const text = body.body;
      if (typeof text !== 'string' || text.trim() === '') throw validation('body', 'BODY_REQUIRED');
      const subject = body.subject === undefined ? undefined : String(body.subject).trim();
      if (s.channel === 'EMAIL' && !subject) throw validation('subject', 'SUBJECT_REQUIRED_FOR_EMAIL');
      const problems = templateProblems(s.key, { subject, body: text });
      if (problems.length) throw validation('body', problems[0]);
      const at = clock();
      const filter = { key: s.key, channel: s.channel, language: s.language };
      const before = await templates.findOne(filter);
      let row;
      if (!before) {
        if (body.expectedVersion !== 0) throw stale();
        try {
          await templates.insertOne({
            ...filter,
            ...(subject ? { subject } : {}),
            body: text,
            status: 'DRAFT',
            publishedSnapshot: null,
            updatedBy: who(actor),
            version: 1,
            createdAt: at,
            updatedAt: at,
          });
        } catch (err) {
          if (err?.code !== 11000) throw err;
          throw stale();
        }
        row = await templates.findOne(filter);
      } else {
        row = await templates.findOneAndUpdate(
          { ...filter, version: body.expectedVersion },
          {
            $set: { body: text, status: 'DRAFT', updatedBy: who(actor), updatedAt: at, ...(subject ? { subject } : {}) },
            ...(subject ? {} : { $unset: { subject: '' } }),
            $inc: { version: 1 },
          },
          { returnDocument: 'after' },
        );
        if (!row) throw stale();
      }
      await audit(
        actor,
        'NOTIFICATION_TEMPLATE_SAVED',
        `${s.key}/${s.channel}/${s.language}`,
        before ? { version: before.version, status: before.status } : null,
        { version: row.version, status: 'DRAFT' },
        { ip, requestId },
      );
      return { status: 200, data: templateResource(row) };
    },

    async publishTemplate({ actor, params, body, ip, requestId }) {
      const s = slot(params);
      const filter = { key: s.key, channel: s.channel, language: s.language };
      const before = await templates.findOne(filter);
      if (!before) throw new ApiError(404, 'NOT_FOUND', 'Not found', 'There is no saved text to publish.');
      if (before.version !== body.expectedVersion) throw stale();
      const at = clock();
      const row = await templates.findOneAndUpdate(
        { ...filter, version: before.version },
        {
          $set: {
            status: 'PUBLISHED',
            publishedSnapshot: { subject: before.subject ?? null, body: before.body, version: before.version + 1, publishedAt: at },
            updatedBy: who(actor),
            updatedAt: at,
          },
          $inc: { version: 1 },
        },
        { returnDocument: 'after' },
      );
      if (!row) throw stale();
      await audit(
        actor,
        'NOTIFICATION_TEMPLATE_PUBLISHED',
        `${s.key}/${s.channel}/${s.language}`,
        { version: before.version, status: before.status },
        { version: row.version, status: 'PUBLISHED' },
        { ip, requestId },
      );
      return { status: 200, data: templateResource(row) };
    },

    async getRouting() {
      const row = await config.findOne({ _id: 'ROUTING' });
      // With nothing saved yet the table is all off and reads as version 1; the first save then creates version 2.
      return { status: 200, data: { routes: fullRoutes(row?.routes), version: row?.version ?? 1 } };
    },

    async putRouting({ actor, body, ip, requestId }) {
      const routes = cleanRoutes(body.routes);
      // A route can only be switched on when the text for every one of its channels is published in both languages.
      for (const r of routes.filter((x) => x.enabled)) {
        for (const channel of r.channels) {
          for (const language of LANGUAGES) {
            const t = await templates.findOne({ key: r.event, channel, language }, { projection: { publishedSnapshot: 1 } });
            if (!t?.publishedSnapshot)
              throw new ApiError(
                409,
                'TEMPLATE_NOT_PUBLISHED',
                'Text not published',
                'Publish the text for every channel in both languages before switching this on.',
                {
                  meta: { errors: [{ path: `routes.${r.event}`, message: `TEMPLATE_NOT_PUBLISHED:${channel}:${language}` }] },
                },
              );
          }
        }
      }
      const at = clock();
      const before = await config.findOne({ _id: 'ROUTING' });
      let row;
      if (!before) {
        if (body.expectedVersion !== 0 && body.expectedVersion !== 1) throw stale();
        try {
          await config.insertOne({ _id: 'ROUTING', routes, updatedBy: who(actor), version: 2, createdAt: at, updatedAt: at });
        } catch (err) {
          if (err?.code !== 11000) throw err;
          throw stale();
        }
        row = await config.findOne({ _id: 'ROUTING' });
      } else {
        row = await config.findOneAndUpdate(
          { _id: 'ROUTING', version: body.expectedVersion },
          { $set: { routes, updatedBy: who(actor), updatedAt: at }, $inc: { version: 1 } },
          { returnDocument: 'after' },
        );
        if (!row) throw stale();
      }
      await audit(
        actor,
        'NOTIFICATION_ROUTING_CHANGED',
        'ROUTING',
        before ? { routes: before.routes, version: before.version } : null,
        { routes: row.routes, version: row.version },
        { ip, requestId },
      );
      return { status: 200, data: { routes: fullRoutes(row.routes), version: row.version } };
    },

    async listProviders() {
      const rows = await config.find({ _id: { $in: PROVIDER_CHANNELS.map((c) => `PROVIDER:${c}`) } }).toArray();
      const items = PROVIDER_CHANNELS.map((channel) => {
        const r = rows.find((x) => x._id === `PROVIDER:${channel}`);
        return r
          ? { channel, enabled: r.enabled, ...(r.senderIdRef ? { senderIdRef: r.senderIdRef } : {}), version: r.version }
          : { channel, enabled: false };
      });
      return { items, nextCursor: null };
    },

    async putProvider({ actor, params, body, ip, requestId }) {
      const channel = params.channel;
      if (!PROVIDER_CHANNELS.includes(channel)) throw new ApiError(404, 'NOT_FOUND', 'Not found', 'There is no such channel.');
      if (typeof body.enabled !== 'boolean') throw validation('enabled', 'MUST_BE_TRUE_OR_FALSE');
      const sender = body.senderIdRef === undefined ? undefined : String(body.senderIdRef).trim();
      if (sender !== undefined && !/^[A-Za-z0-9._:@/+-]{0,100}$/.test(sender)) throw validation('senderIdRef', 'SENDER_NOT_VALID');
      if (body.enabled) {
        if (!sender) throw validation('senderIdRef', 'SENDER_REQUIRED_WHEN_ON');
        // The credentials live in the secret manager. Until the API can confirm they are there, a provider cannot be switched on.
        if (!(await credentialsPresent(channel)))
          throw new ApiError(
            409,
            'PROVIDER_CREDENTIALS_NOT_CONFIGURED',
            'Credentials missing',
            'The provider credentials are not set up in the secret manager yet.',
          );
      }
      const _id = `PROVIDER:${channel}`;
      const at = clock();
      const before = await config.findOne({ _id });
      const fields = { channel, enabled: body.enabled, ...(sender ? { senderIdRef: sender } : {}), updatedBy: who(actor), updatedAt: at };
      let row;
      if (!before) {
        if (body.expectedVersion !== 0) throw stale();
        try {
          await config.insertOne({ _id, ...fields, version: 1, createdAt: at });
        } catch (err) {
          if (err?.code !== 11000) throw err;
          throw stale();
        }
        row = await config.findOne({ _id });
      } else {
        row = await config.findOneAndUpdate(
          { _id, version: body.expectedVersion },
          { $set: fields, ...(sender ? {} : { $unset: { senderIdRef: '' } }), $inc: { version: 1 } },
          { returnDocument: 'after' },
        );
        if (!row) throw stale();
      }
      await audit(
        actor,
        'NOTIFICATION_PROVIDER_CHANGED',
        _id,
        before ? { enabled: before.enabled, senderIdRef: before.senderIdRef ?? null, version: before.version } : null,
        { enabled: row.enabled, senderIdRef: row.senderIdRef ?? null, version: row.version },
        { ip, requestId },
      );
      return {
        status: 200,
        data: { channel, enabled: row.enabled, ...(row.senderIdRef ? { senderIdRef: row.senderIdRef } : {}), version: row.version },
      };
    },
  });
}
