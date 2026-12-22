// Reading the audit log (D-0120; PRD 6.6 audit row; Blueprint 4.7). Read only: this module has no write path, and the log itself has none
// either. The stored before and after snapshots are never returned: the contract exposes only a hash of each, so a reader can tell that
// a value changed without seeing the value. The address is shown with its last part hidden, and the device only as a hash.
import crypto from 'node:crypto';
import { ApiError } from '@kpf/shared';
import { appendAuditEvent, readAuditEvent, readAuditEvents } from '../db/audit.js';
import { decodeCursor } from './onboarding-service.js';
import { parseLimit } from './session-service.js';

const MANAGEMENT_ROLES = new Set(['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING']);
const sha256 = (t) => crypto.createHash('sha256').update(t).digest('hex');
const validation = (errors) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', { meta: { errors } });

// Keys sorted so the same content always gives the same hash.
function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v instanceof Date) return JSON.stringify(v.toISOString());
  if (v && typeof v === 'object') {
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

export function maskIp(ip) {
  if (typeof ip !== 'string' || !ip) return undefined;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return `${ip.split('.').slice(0, 3).join('.')}.x`;
  if (ip.includes(':')) return `${ip.split(':').slice(0, 3).join(':')}::x`;
  return undefined;
}

export function toAuditEventResource(e) {
  return {
    id: e.eventId,
    actor: {
      id: e.actorUserId ?? 'system',
      displayName: e.actorName ?? e.actorRole,
      ...(MANAGEMENT_ROLES.has(e.actorRole) ? { role: e.actorRole } : {}),
    },
    action: e.action,
    module: e.module,
    ...(e.actorUsername ? { actorUsername: e.actorUsername } : {}),
    ...(e.userAgent ? { application: e.userAgent } : {}),
    ...(e.targetId ? { recordId: e.targetId } : {}),
    ...(e.before ? { oldValueHash: sha256(canonical(e.before)) } : {}),
    ...(e.after ? { newValueHash: sha256(canonical(e.after)) } : {}),
    ...(maskIp(e.ip) ? { ipAddressMasked: maskIp(e.ip) } : {}),
    ...(e.deviceId ? { deviceIdHash: sha256(e.deviceId) } : {}),
    ...(e.reason ? { reason: e.reason } : {}),
    occurredAt: e.createdAt.toISOString(),
    requestId: e.requestId,
  };
}

const shortText = (name, v) => {
  if (v === undefined) return undefined;
  if (typeof v !== 'string' || v.length < 1 || v.length > 100) throw validation([{ path: name, message: 'TEXT_LENGTH' }]);
  return v;
};
const when = (name, v) => {
  if (v === undefined) return undefined;
  const d = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? new Date(v) : null;
  if (!d || Number.isNaN(d.getTime())) throw validation([{ path: name, message: 'DATE_NOT_VALID' }]);
  return d;
};

export function createAuditReadService({ db }) {
  // PRD 19.2: access to the audit log is itself logged. Written after the read, so a view never lists itself; if it cannot be
  // written the request fails.
  const noteView = ({ viewer, ip, requestId }, targetId, filters) =>
    appendAuditEvent(db, {
      actorUserId: viewer.id,
      actorRole: viewer.role,
      actorName: viewer.fullName,
      action: 'AUDIT_LOG_VIEWED',
      module: 'audit',
      targetType: 'auditLog',
      targetId,
      after: filters,
      ip: ip ?? null,
      requestId,
    });

  return Object.freeze({
    async list({ query, ...who }) {
      const limit = parseLimit(query.limit);
      const filter = {};
      const actorId = shortText('actorId', query.actorId);
      const action = shortText('action', query.action);
      const module = shortText('module', query.module);
      const from = when('from', query.from);
      const to = when('to', query.to);
      if (actorId) filter.actorUserId = actorId;
      if (action) filter.action = action;
      if (module) filter.module = module;
      if (from || to) filter.createdAt = { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) };
      if (from && to && from > to) throw validation([{ path: 'from', message: 'AFTER_TO' }]);
      const and = [];
      if (query.cursor !== undefined) {
        const c = decodeCursor(query.cursor);
        and.push({ $or: [{ createdAt: { $lt: c.t } }, { createdAt: c.t, _id: { $lt: c.i } }] });
      }
      const rows = await readAuditEvents(db, { filter: and.length ? { ...filter, $and: and } : filter, limit: limit + 1 });
      const page = rows.slice(0, limit);
      const used = Object.fromEntries(Object.entries({ actorId, action, module, from, to }).filter(([, v]) => v));
      await noteView(who, 'search', { ...used, laterPage: query.cursor !== undefined });
      const last = page[page.length - 1];
      return {
        items: page.map(toAuditEventResource),
        nextCursor:
          rows.length > limit
            ? Buffer.from(JSON.stringify({ t: last.createdAt.getTime(), i: String(last._id) })).toString('base64url')
            : null,
      };
    },
    async get({ id, ...who }) {
      const e = typeof id === 'string' && id.length <= 100 ? await readAuditEvent(db, id) : null;
      if (!e) throw new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
      await noteView(who, e.eventId, undefined);
      return { status: 200, data: toAuditEventResource(e) };
    },
  });
}
