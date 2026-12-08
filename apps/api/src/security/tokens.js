import crypto from 'node:crypto';

export const sha256Hex = (text) => crypto.createHash('sha256').update(text).digest('hex');

// 256 bits from the operating system's random source, URL-safe. Raw tokens are shown to the holder once and only their hash is stored.
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');

export function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// CSRF token for cookie-authenticated admin requests (contract: X-CSRF-Token, 16+ characters). Derived from the session id with a
// server secret, so nothing extra is stored and a token from one session is useless in another.
export function csrfTokenFor(secret, sessionId) {
  return crypto.createHmac('sha256', secret).update(`csrf:${sessionId}`).digest('base64url');
}

export function readBearer(header) {
  if (typeof header !== 'string') return null;
  const m = /^Bearer ([A-Za-z0-9_-]{20,512})$/.exec(header);
  return m ? m[1] : null;
}

export function readCookie(header, name) {
  if (typeof header !== 'string') return null;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) {
      const v = part.slice(i + 1).trim();
      return /^[A-Za-z0-9_-]{20,512}$/.test(v) ? v : null;
    }
  }
  return null;
}
