// A stand-in for the breach range service: no network. The listed passwords answer as "seen in a breach".
import { createHash } from 'node:crypto';
import { createBreachCheck } from '../../src/security/breach-check.js';

export const sha1Upper = (s) => createHash('sha1').update(s, 'utf8').digest('hex').toUpperCase();

export function stubBreachCheck(breached) {
  const fetchImpl = async (url) => {
    const prefix = url.slice(-5);
    const rows = breached
      .map(sha1Upper)
      .filter((h) => h.startsWith(prefix))
      .map((h) => `${h.slice(5)}:12`);
    return { ok: true, status: 200, text: async () => ['0'.repeat(35) + ':0', ...rows].join('\r\n') };
  };
  return createBreachCheck({ mode: 'hibp', fetchImpl });
}
