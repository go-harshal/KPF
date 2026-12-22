import crypto from 'node:crypto';
import { ObjectId } from 'mongodb';
import { requestContext } from './request-context.js';
import { looksLikeSecretName } from '../security/secret-names.js';

// Business audit log (Blueprint 4.7, 5.3.12). INSERT-ONLY: this module deliberately exports no update or delete path,
// and a test enforces that. The database-level control (an audit principal with insert and find only) is an
// infrastructure task and is NOT provided by this file.
export const AUDIT_COLLECTION = 'auditEvents';

const MAX_PAYLOAD_BYTES = 64 * 1024;

// PRD 19.2 also asks for the username. A staff member's username is their email address; it is read here so no caller can forget it.
// Customers are identified by id and name only: their email is not copied into a log that can never be erased (D-0317).
const STAFF_ROLES = new Set(['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING']);
async function staffUsername(db, input, session) {
  if (!STAFF_ROLES.has(input.actorRole) || !ObjectId.isValid(input.actorUserId)) return null;
  const user = await db.collection('users').findOne({ _id: new ObjectId(input.actorUserId) }, { session, projection: { email: 1 } });
  return user?.email ?? null;
}

/** Refuse to write credentials or payment secrets into before/after. Redact in the caller; do not rely on this alone. */
export function assertNoSecrets(value, path = 'payload') {
  if (value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) return value.forEach((v, i) => assertNoSecrets(v, `${path}[${i}]`));
  for (const [key, inner] of Object.entries(value)) {
    if (looksLikeSecretName(key)) {
      throw new TypeError(`audit payload field "${path}.${key}" looks like a secret; redact it before auditing`);
    }
    assertNoSecrets(inner, `${path}.${key}`);
  }
}

function text(name, value, max, { required = true } = {}) {
  if (value === undefined || value === null) {
    if (required) throw new TypeError(`audit field ${name} is required`);
    return null;
  }
  if (typeof value !== 'string' || (required && value.length === 0)) throw new TypeError(`audit field ${name} must be a non-empty string`);
  if (value.length > max) throw new TypeError(`audit field ${name} is longer than ${max}`);
  return value;
}

function snapshot(name, value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) throw new TypeError(`audit field ${name} must be an object`);
  assertNoSecrets(value, name);
  if (Buffer.byteLength(JSON.stringify(value)) > MAX_PAYLOAD_BYTES)
    throw new TypeError(`audit field ${name} is larger than ${MAX_PAYLOAD_BYTES} bytes`);
  return value;
}

const applicationContext = (v) => (v ? String(v).slice(0, 512) : null);

/**
 * Append one audit event. Pass `session` to commit it in the same transaction as the change it records.
 * System actors (worker, webhook) use actorUserId null and actorRole 'SYSTEM'. Returns the new eventId.
 */
export async function appendAuditEvent(db, input, { session, clock = () => new Date() } = {}) {
  const event = {
    eventId: crypto.randomUUID(),
    actorUserId: text('actorUserId', input.actorUserId, 100, { required: false }),
    actorRole: text('actorRole', input.actorRole, 50),
    actorName: text('actorName', input.actorName, 200, { required: false }),
    actorUsername: text('actorUsername', input.actorUsername ?? (await staffUsername(db, input, session)), 200, { required: false }),
    action: text('action', input.action, 100),
    module: text('module', input.module, 100),
    targetType: text('targetType', input.targetType, 100),
    targetId: text('targetId', input.targetId, 100, { required: false }),
    before: snapshot('before', input.before),
    after: snapshot('after', input.after),
    ip: text('ip', input.ip, 64, { required: false }),
    userAgent: applicationContext(input.userAgent ?? requestContext.getStore()?.userAgent),
    deviceId: text('deviceId', input.deviceId, 200, { required: false }),
    requestId: text('requestId', input.requestId, 100),
    approval: snapshot('approval', input.approval),
    reason: text('reason', input.reason, 1000, { required: false }),
    createdAt: clock(),
  };
  if (event.actorUserId === null && event.actorRole !== 'SYSTEM') throw new TypeError('actorUserId is required unless actorRole is SYSTEM');
  await db.collection(AUDIT_COLLECTION).insertOne(event, { session });
  return event.eventId;
}

/** Read side (D-0120). Newest first. `filter` is built by the caller from allow-listed fields; there is still no write path but insert. */
export async function readAuditEvents(db, { filter, limit }) {
  return db.collection(AUDIT_COLLECTION).find(filter).sort({ createdAt: -1, _id: -1 }).limit(limit).toArray();
}
export async function readAuditEvent(db, eventId) {
  return db.collection(AUDIT_COLLECTION).findOne({ eventId });
}

export const auditSpec = Object.freeze({
  name: AUDIT_COLLECTION,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['eventId', 'actorRole', 'action', 'module', 'targetType', 'requestId', 'createdAt'],
      properties: {
        eventId: { bsonType: 'string', minLength: 1 },
        actorUserId: { bsonType: ['string', 'null'] },
        actorRole: { bsonType: 'string', minLength: 1 },
        action: { bsonType: 'string', minLength: 1 },
        module: { bsonType: 'string', minLength: 1 },
        targetType: { bsonType: 'string', minLength: 1 },
        targetId: { bsonType: ['string', 'null'] },
        before: { bsonType: ['object', 'null'] },
        after: { bsonType: ['object', 'null'] },
        requestId: { bsonType: 'string', minLength: 1 },
        createdAt: { bsonType: 'date' },
      },
    },
  },
  // Blueprint 5.4. No TTL: audit evidence is never expired by the database.
  indexes: [
    { key: { eventId: 1 }, options: { name: 'uniq_eventId', unique: true } },
    { key: { createdAt: -1 }, options: { name: 'createdAt_desc' } },
    { key: { targetType: 1, targetId: 1, createdAt: -1 }, options: { name: 'target_createdAt' } },
    { key: { actorUserId: 1, createdAt: -1 }, options: { name: 'actor_createdAt' } },
    { key: { module: 1, createdAt: -1 }, options: { name: 'module_createdAt' } },
    { key: { action: 1, createdAt: -1 }, options: { name: 'action_createdAt' } },
  ],
});
