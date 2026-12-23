// Makes a value safe to write to a log line. PRD 19.2: passwords, OTPs, access tokens, API keys, secret values and full payment-card
// credentials must never be written to logs, and sensitive personal information is masked. Two layers:
//   1. by field NAME: a field called password, token, secret, authorization, cookie, otp, ... has its value replaced outright;
//   2. by VALUE shape, inside any string: email addresses and Indian mobile numbers are masked, long opaque strings (the shape of
//      every token this system issues) and "Bearer ..." headers are replaced.
// It never throws, never follows a cycle (depth is capped) and caps the size of what it returns, because a log call must not be
// able to crash a request or fill a disk. LIMIT: layer 2 is pattern matching, not proof; a secret that does not look like a token
// and sits under an innocent field name would pass. Callers should still log identifiers, not data.
import { looksLikeSecretName } from '../security/secret-names.js';

export const LIMITS = Object.freeze({ depth: 4, keys: 50, items: 20, string: 500 });
const REDACTED = '[redacted]';

const EMAIL = /([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;
// Any 10 digits, optionally written with +91 or 91 in front, not part of a longer digit run (an amount or an id). It does not test
// the first digit (registration does not either), so over-masking is possible and harmless; under-masking would not be.
const MOBILE = /(?<![0-9])(?:\+?91)?([0-9]{6})([0-9]{4})(?![0-9])/g;
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const OPAQUE = /[A-Za-z0-9_-]{32,}/g;
// An operation's name from the contract, such as post_admin_assets_upload_intents, is long enough to look like a token. Kept readable
// in the operationId field only, so that a log line says which operation failed or was refused.
const OPERATION_ID = /^(get|post|put|patch|delete)(_[a-z]{1,20})+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OBJECT_ID = /^[0-9a-f]{24}$/i;

export function redactString(value) {
  let out = String(value);
  if (out.length > LIMITS.string) out = `${out.slice(0, LIMITS.string)}...[cut]`;
  out = out.replace(BEARER, 'Bearer [redacted]');
  out = out.replace(EMAIL, (_m, first, domain) => `${first}***@${domain}`);
  out = out.replace(MOBILE, (_m, _head, tail) => `XXXXXX${tail}`);
  out = out.replace(OPAQUE, (m) => (UUID.test(m) ? m : '[token]'));
  return out;
}

function walk(value, depth) {
  if (value === null || value === undefined) return value;
  switch (typeof value) {
    case 'string':
      // A 24-character hex string is a database id and is kept readable; everything else goes through the patterns.
      return OBJECT_ID.test(value) ? value : redactString(value);
    case 'number':
      return Number.isFinite(value) ? value : String(value);
    case 'boolean':
      return value;
    case 'bigint':
      return String(value);
    case 'function':
    case 'symbol':
      return '[unsupported]';
    default:
      break;
  }
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? 'invalid-date' : value.toISOString();
  if (Buffer.isBuffer(value) || ArrayBuffer.isView(value)) return `[binary ${value.byteLength} bytes]`;
  if (depth >= LIMITS.depth) return '[too deep]';
  if (value instanceof Error) return { name: value.name, code: value.code };
  if (Array.isArray(value)) {
    const out = value.slice(0, LIMITS.items).map((v) => walk(v, depth + 1));
    if (value.length > LIMITS.items) out.push(`[${value.length - LIMITS.items} more]`);
    return out;
  }
  const out = {};
  let count = 0;
  let keys;
  try {
    keys = Object.keys(value);
  } catch {
    return '[unreadable]';
  }
  for (const key of keys) {
    if (count++ >= LIMITS.keys) {
      out['[more]'] = keys.length - LIMITS.keys;
      break;
    }
    if (looksLikeSecretName(key)) {
      out[key] = REDACTED;
      continue;
    }
    try {
      const item = value[key];
      out[key] = key === 'operationId' && typeof item === 'string' && OPERATION_ID.test(item) ? item : walk(item, depth + 1);
    } catch {
      out[key] = '[unreadable]';
    }
  }
  return out;
}

export function redact(value) {
  try {
    return walk(value, 0);
  } catch {
    return '[unreadable]';
  }
}
