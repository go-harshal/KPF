// Argon2id password hashing (PRD 7.2, Blueprint 5.3.2). Parameters are the OWASP minimum profile (19 MiB, 2 passes, 1 lane);
// raise them after measuring on the production task size (they are stored in each hash, so old hashes keep verifying).
import { hash, verify, Algorithm } from '@node-rs/argon2';

const PARAMS = Object.freeze({ algorithm: Algorithm.Argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });

export const hashPassword = (password) => hash(password, PARAMS);

export async function verifyPassword(encoded, password) {
  if (typeof encoded !== 'string' || typeof password !== 'string') return false;
  try {
    return await verify(encoded, password);
  } catch {
    return false;
  }
}

// When the account does not exist, verify against a real hash anyway so the response time does not show whether it does.
let dummy;
export async function dummyVerify(password) {
  dummy ??= await hashPassword('kpf-dummy-password-not-used-by-anyone');
  await verifyPassword(dummy, typeof password === 'string' ? password : '');
  return false;
}
