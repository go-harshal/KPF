// Encrypts a small secret (a TOTP seed) for storage: AES-256-GCM, a fresh 96-bit nonce per value, and the owner record id
// bound in as additional data so a sealed value copied to another record fails to open. The key comes from the environment
// (MFA_SECRET_ENCRYPTION_KEY, 32 bytes base64); in staging and production it must come from AWS Secrets Manager or KMS.
// LIMIT: this is application-level encryption with a single key. Key rotation and KMS envelope encryption are not built.
import crypto from 'node:crypto';

export function parseKey(base64) {
  const key = Buffer.from(String(base64 ?? ''), 'base64');
  if (key.length !== 32) throw new Error('MFA_SECRET_ENCRYPTION_KEY must be 32 bytes, base64 encoded');
  return key;
}

export function seal(key, plaintext, aad) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(aad));
  const body = Buffer.concat([c.update(plaintext, 'utf8'), c.final()]);
  return `v1.${iv.toString('base64url')}.${body.toString('base64url')}.${c.getAuthTag().toString('base64url')}`;
}

export function unseal(key, sealed, aad) {
  const parts = String(sealed).split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') throw new Error('unrecognised sealed value');
  const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(parts[1], 'base64url'));
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(Buffer.from(parts[3], 'base64url'));
  return Buffer.concat([d.update(Buffer.from(parts[2], 'base64url')), d.final()]).toString('utf8');
}
