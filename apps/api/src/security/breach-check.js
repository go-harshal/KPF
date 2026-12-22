// Refuses a new password that appears in public breach lists (SEC-045, D-0288), using the Pwned Passwords range service.
// Only the first 5 characters of the password's SHA-1 are sent; the service answers with every suffix under that prefix and the
// comparison is made here, so neither the password nor its full hash leaves the server. SHA-1 is used because it is the service's
// index; it is not how passwords are stored (Argon2id is).
// It fails OPEN: if the service is slow or unreachable the other password rules still apply and the person is not locked out of
// registering or resetting. The failure is logged without any part of the password or hash.
import { createHash } from 'node:crypto';
import { ApiError } from '@kpf/shared';

export const BREACH_RANGE_URL = 'https://api.pwnedpasswords.com/range/';
export const BREACH_TIMEOUT_MS = 2000;

export function createBreachCheck({ mode = 'none', fetchImpl = globalThis.fetch, timeoutMs = BREACH_TIMEOUT_MS, log = () => {} } = {}) {
  async function isBreached(password) {
    if (mode !== 'hibp' || typeof password !== 'string') return false;
    const hash = createHash('sha1').update(password, 'utf8').digest('hex').toUpperCase();
    try {
      const res = await fetchImpl(BREACH_RANGE_URL + hash.slice(0, 5), {
        headers: { 'Add-Padding': 'true' },
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) throw new Error(`status ${res.status}`);
      const suffix = hash.slice(5);
      // Padding rows carry a count of 0 and mean nothing.
      return (await res.text()).split('\n').some((line) => {
        const [found, count] = line.trim().split(':');
        return found === suffix && Number(count) > 0;
      });
    } catch (err) {
      log('warn', { message: 'password breach check unavailable', reason: err?.name === 'TimeoutError' ? 'timeout' : 'request failed' });
      return false;
    }
  }

  async function assertNotBreached(password) {
    if (await isBreached(password))
      throw new ApiError(422, 'PASSWORD_REJECTED', 'Password not accepted', 'Choose a longer, less common password (BREACHED).');
  }

  return Object.freeze({ isBreached, assertNotBreached });
}
