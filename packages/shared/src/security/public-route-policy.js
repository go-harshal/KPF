// Policy for the five public account routes: register, verify, resend, password forgot, password reset.
//
// Owner (2026-12-08 17:08 IST): "Do the recommended according to the best of your knowledge." PRD 7.4 requires that
// verification, resend and password-reset requests are public, rate-limited and answer the same way whether or not an
// account exists. I proposed the numbers below (D-0080) and the owner accepted them at 17:46 IST: "Proceed with the numbers
// you have suggested" (D-0082). They are configuration, not law: the API takes them from here until a settings store exists.
//
// Two rules do the work:
//  1. UNIFORM ANSWER. For one operation, the success answer is byte-identical (apart from requestId) for a known and an unknown
//     account, and every failure that could depend on an account's existence collapses into one answer. Only the statuses in
//     `statuses` may ever leave the route; 401, 403, 404, 409, 410, 412, 423 and 428 are not among them.
//  2. COUNT EVERYTHING. Every attempt counts against its limits whether or not the account exists, so a 429 reveals nothing.
//
// What this module cannot guarantee (handlers do not exist yet, SEC-041/P1-079): equal work and equal timing inside the
// handler. The handler rule is: validate, count, enqueue any email to the outbox, return the fixed answer. Never send mail,
// hash a password or touch the account inline on the path that differs between known and unknown accounts.

const HOUR = 3600;

// key: which subject the counter belongs to. 'ip' = client address, 'email' = normalised email address.
// Callers pass an already-hashed subject; this module never sees or stores a raw email address or logs anything.
export const PUBLIC_ROUTE_POLICY = Object.freeze({
  post_auth_customer_register: Object.freeze({
    limits: Object.freeze([
      Object.freeze({ key: 'ip', max: 5, windowSeconds: HOUR }),
      Object.freeze({ key: 'email', max: 3, windowSeconds: HOUR }),
    ]),
    cooldownSeconds: 0,
    successStatus: 202,
    statuses: Object.freeze([202, 400, 413, 415, 422, 429, 500, 503]),
    message: 'Please check your email for the next step.',
    // Owner 17:46 IST (D-0084): no duplicate mobile numbers. PRD and Blueprint 5.4 already block a repeated mobile or email.
    note: 'Duplicate rule (owner 2026-12-08 17:46 IST: no duplicate mobile numbers; the same holds for email addresses): a main mobile number (compared on its 10 digits, with or without +91; the app is for Indian numbers only) or an email address that already belongs to an account creates no new account. Only the main mobile is checked: alternateMobile is not compared with any other account (owner 2026-12-08 17:57 IST, D-0086, D-0087). The HTTP answer is still the identical 202 so it cannot be used to find out who is registered; the person is told by email at the address entered that the details are already in use. Residual risk (SEC-044): a caller who owns a mailbox can still learn from that email whether a number is registered; the per-IP and per-email limits slow this down but do not stop it.',
  }),
  post_auth_email_verify: Object.freeze({
    limits: Object.freeze([Object.freeze({ key: 'ip', max: 10, windowSeconds: HOUR })]),
    cooldownSeconds: 0,
    successStatus: 200,
    statuses: Object.freeze([200, 400, 413, 415, 422, 429, 500, 503]),
    message: 'Your email address is verified.',
    failure: Object.freeze({
      status: 400,
      code: 'LINK_INVALID_OR_EXPIRED',
      title: 'This link is not valid or has expired',
    }),
  }),
  post_auth_email_resend: Object.freeze({
    limits: Object.freeze([
      Object.freeze({ key: 'ip', max: 10, windowSeconds: HOUR }),
      Object.freeze({ key: 'email', max: 3, windowSeconds: HOUR }),
    ]),
    cooldownSeconds: 60,
    successStatus: 200,
    statuses: Object.freeze([200, 400, 413, 415, 422, 429, 500, 503]),
    message: 'If an account is waiting for verification, we have sent a new verification email to that address.',
  }),
  post_auth_password_forgot: Object.freeze({
    limits: Object.freeze([
      Object.freeze({ key: 'ip', max: 10, windowSeconds: HOUR }),
      Object.freeze({ key: 'email', max: 3, windowSeconds: HOUR }),
    ]),
    cooldownSeconds: 60,
    successStatus: 200,
    statuses: Object.freeze([200, 400, 413, 415, 422, 429, 500, 503]),
    message: 'If an account uses that address, we have sent a password reset email to it.',
  }),
  post_auth_password_reset: Object.freeze({
    limits: Object.freeze([Object.freeze({ key: 'ip', max: 10, windowSeconds: HOUR })]),
    cooldownSeconds: 0,
    successStatus: 200,
    statuses: Object.freeze([200, 400, 413, 415, 422, 429, 500, 503]),
    message: 'Your password has been changed.',
    failure: Object.freeze({
      status: 400,
      code: 'LINK_INVALID_OR_EXPIRED',
      title: 'This link is not valid or has expired',
    }),
  }),
});

export const PUBLIC_ROUTE_IDS = Object.freeze(Object.keys(PUBLIC_ROUTE_POLICY));

// Statuses that would tell a caller something about an account or a token and so must never be returned by these routes.
export const FORBIDDEN_PUBLIC_STATUSES = Object.freeze([401, 403, 404, 409, 410, 412, 423, 428]);

// Link and registration lifetimes. The PRD says the links are "single-use and expire" (7.4, 7.5) and names no duration; I proposed
// these (D-0080), the owner accepted them (D-0082), and the bounds stop a bad setting from disabling expiry or making links useless.
export const LIFETIME_SETTINGS = Object.freeze({
  emailVerificationTtlMinutes: Object.freeze({
    env: 'EMAIL_VERIFICATION_TTL_MINUTES',
    default: 1440,
    min: 15,
    max: 4320,
    source: 'owner-accepted',
  }),
  passwordResetTtlMinutes: Object.freeze({ env: 'PASSWORD_RESET_TTL_MINUTES', default: 30, min: 5, max: 120, source: 'owner-accepted' }),
  // 30 days is the owner's number (2026-12-08 17:08 IST); the 1..365 bound is mine.
  unverifiedRegistrationPurgeDays: Object.freeze({
    env: 'UNVERIFIED_REGISTRATION_PURGE_DAYS',
    default: 30,
    min: 1,
    max: 365,
    source: 'owner',
  }),
  // Owner 2026-12-09 12:42 IST: "Yes, 30 Days for Drafts as well." Counted from the day the draft was made (D-0108); bound 1..365 is mine.
  draftPurgeDays: Object.freeze({ env: 'DRAFT_PURGE_DAYS', default: 30, min: 1, max: 365, source: 'owner' }),
});

function routeOf(operationId) {
  const r = PUBLIC_ROUTE_POLICY[operationId];
  if (!r) throw new Error(`not a policed public route: ${operationId}`);
  return r;
}

// The one success body. Contains no account id, no status and no timestamp: nothing that differs between accounts.
export function publicAcknowledgement(operationId, requestId) {
  return { requestId, message: routeOf(operationId).message };
}

// The one failure for a token that is unknown, expired, already used or tied to a missing account (verify and reset only).
export function publicFailure(operationId) {
  const f = routeOf(operationId).failure;
  if (!f) throw new Error(`${operationId} has no token failure`);
  return { ...f };
}

export function isStatusAllowed(operationId, status) {
  return routeOf(operationId).statuses.includes(status);
}

// Short human text for the contract's x-rate-limit field, derived so the contract cannot drift from the numbers above.
export function describeLimits(operationId) {
  const r = routeOf(operationId);
  const per = r.limits.map(
    (l) =>
      `${l.max} per ${l.windowSeconds === HOUR ? 'hour' : `${l.windowSeconds} s`} per ${l.key === 'ip' ? 'IP address' : 'email address'}`,
  );
  if (r.cooldownSeconds) per.push(`at least ${r.cooldownSeconds} s between two requests for the same email address`);
  return `${per.join('; ')}. Every attempt is counted whether or not the account exists. Owner accepted these numbers on 2026-12-08 17:46 IST (D-0082); they are settings.`;
}

// Fixed-window counters. `store` is anything with get(key) and set(key, value); an in-memory Map-like object is used in tests.
// A production store must be shared between API instances and survive a restart (Mongo TTL collection); that is not built.
export function createPublicRateLimiter({ clock = () => Date.now(), store = new Map(), policy = PUBLIC_ROUTE_POLICY } = {}) {
  function check(operationId, subjects) {
    const r = policy[operationId];
    if (!r) throw new Error(`not a policed public route: ${operationId}`);
    const now = Math.floor(clock() / 1000);
    let retryAfter = 0;
    // Look at every rule first, then count only if all of them allow the attempt. A refused attempt is not counted, so a
    // caller who keeps retrying neither extends their own wait nor uses up another caller's budget.
    const touched = [];
    for (const l of r.limits) {
      const subject = subjects?.[l.key];
      if (typeof subject !== 'string' || subject === '') throw new Error(`missing ${l.key} subject for ${operationId}`);
      const k = `${operationId}|${l.key}|${subject}`;
      const cur = store.get(k);
      const w = cur && now < cur.start + l.windowSeconds ? cur : { start: now, count: 0 };
      touched.push([k, w]);
      if (w.count >= l.max) retryAfter = Math.max(retryAfter, w.start + l.windowSeconds - now);
    }
    if (r.cooldownSeconds) {
      const subject = subjects?.email;
      if (typeof subject !== 'string' || subject === '') throw new Error(`missing email subject for ${operationId}`);
      const ck = `${operationId}|cooldown|${subject}`;
      const last = store.get(ck);
      if (last && now < last.at + r.cooldownSeconds) retryAfter = Math.max(retryAfter, last.at + r.cooldownSeconds - now);
      else if (retryAfter === 0) store.set(ck, { at: now });
    }
    if (retryAfter > 0) return { allowed: false, retryAfterSeconds: retryAfter };
    for (const [k, w] of touched) store.set(k, { start: w.start, count: w.count + 1 });
    return { allowed: true, retryAfterSeconds: 0 };
  }
  return { check };
}
