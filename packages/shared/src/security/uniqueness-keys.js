// Keys used to decide "same number" for the two uniqueness rules the owner set on 2026-12-08 (17:46 IST):
//   1. no repeat bank transaction number on counter cash (D-0083);
//   2. no duplicate mobile number across accounts (D-0084; the PRD and Blueprint 5.4 already blocked it).
// One function per rule so the API, the unique indexes and the tests all compare the same way. Pure; no I/O.

// Mobile: the contract pattern is an optional "+" and 7 to 15 digits (no spaces). The key is the digits only, so "+9198..." and
// "9198..." are the same number. LIMIT: a number typed with and without its country code ("9876543210" and "919876543210") gives
// two different keys, because the PRD sets no country rule and I will not guess one (OPEN-17).
export function mobileKey(raw) {
  if (typeof raw !== 'string') return null;
  const m = /^\+?([0-9]{7,15})$/.exec(raw);
  return m ? m[1] : null;
}

// Bank transaction number: typed by hand from a bank record. The key is the letters and digits only, in upper case, so "utr-1234",
// "UTR 1234" and "UTR1234" are the same number. A number with fewer than 4 letters or digits is refused (null): punctuation-only
// input would otherwise collide with everything.
export function bankNumberKey(raw) {
  if (typeof raw !== 'string') return null;
  if (!/^[A-Za-z0-9][A-Za-z0-9 ./_-]{3,63}$/.test(raw)) return null;
  const key = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return key.length >= 4 ? key : null;
}

export const BANK_NUMBER_PATTERN = '^[A-Za-z0-9][A-Za-z0-9 ./_-]*$';
