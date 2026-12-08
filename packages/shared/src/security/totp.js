// TOTP (RFC 6238) over HOTP (RFC 4226), SHA-1, 30 second steps, 6 digits: what every common authenticator app supports.
// No dependency: node:crypto only, checked against the RFC test vectors in packages/shared/test/totp.test.js.
// Management MFA default method (D-0005, D-0021). Pure functions; the caller keeps the secret in protected storage.
import crypto from 'node:crypto';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text) {
  if (typeof text !== 'string' || !/^[A-Z2-7]+=*$/i.test(text)) throw new TypeError('not a base32 string');
  const clean = text.replace(/=+$/, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of clean) {
    value = (value << 5) | ALPHABET.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function generateSecret(bytes = 20) {
  return base32Encode(crypto.randomBytes(bytes));
}

export function hotp(secret, counter, digits = 6) {
  const key = Buffer.isBuffer(secret) ? secret : base32Decode(secret);
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', key).update(msg).digest();
  const o = h[h.length - 1] & 15;
  const bin = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(bin % 10 ** digits).padStart(digits, '0');
}

export const STEP_SECONDS = 30;
export const stepAt = (ms, stepSeconds = STEP_SECONDS) => Math.floor(ms / 1000 / stepSeconds);

export function totp(secret, ms, { digits = 6, stepSeconds = STEP_SECONDS } = {}) {
  return hotp(secret, stepAt(ms, stepSeconds), digits);
}

// Accepts the current step and `window` steps either side (clock drift). `lastAcceptedStep` stops a code being used twice:
// a step at or below it is refused. Returns { ok, step }; the caller must store `step` when ok.
export function verifyTotp(secret, code, { nowMs, window = 1, lastAcceptedStep = -1, digits = 6, stepSeconds = STEP_SECONDS } = {}) {
  if (!Number.isFinite(nowMs)) throw new TypeError('verifyTotp needs nowMs');
  if (typeof code !== 'string' || !new RegExp(`^[0-9]{${digits}}$`).test(code)) return { ok: false, step: null };
  const centre = stepAt(nowMs, stepSeconds);
  let found = null;
  // Compare every candidate in constant time and do not stop early, so timing does not show which step matched.
  for (let s = centre - window; s <= centre + window; s++) {
    const expected = hotp(secret, s, digits);
    const same = crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(code));
    if (same && s > lastAcceptedStep && (found === null || s > found)) found = s;
  }
  return found === null ? { ok: false, step: null } : { ok: true, step: found };
}

export function otpauthUri({ secret, account, issuer }) {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=${STEP_SECONDS}`;
}
