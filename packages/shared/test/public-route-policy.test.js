import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PUBLIC_ROUTE_POLICY,
  PUBLIC_ROUTE_IDS,
  FORBIDDEN_PUBLIC_STATUSES,
  LIFETIME_SETTINGS,
  publicAcknowledgement,
  publicFailure,
  isStatusAllowed,
  describeLimits,
  createPublicRateLimiter,
} from '../src/security/public-route-policy.js';
import { authz } from '../src/index.js';

test('the five public account routes are exactly the ones the policy covers, and all are public in the authorisation map', () => {
  assert.deepEqual([...PUBLIC_ROUTE_IDS].sort(), [
    'post_auth_customer_register',
    'post_auth_email_resend',
    'post_auth_email_verify',
    'post_auth_password_forgot',
    'post_auth_password_reset',
  ]);
  for (const id of PUBLIC_ROUTE_IDS) assert.equal(authz.OPERATIONS[id].kind, 'public', id);
});

test('no policed route may return a status that tells a caller about an account or a token', () => {
  for (const id of PUBLIC_ROUTE_IDS) {
    const r = PUBLIC_ROUTE_POLICY[id];
    for (const s of FORBIDDEN_PUBLIC_STATUSES) assert.equal(isStatusAllowed(id, s), false, `${id} must not return ${s}`);
    assert.ok(r.statuses.includes(r.successStatus), id);
    assert.ok(r.statuses.includes(429), `${id} must be able to answer 429`);
  }
});

test('the success answer is identical for any account state: it carries only the request id and a fixed message', () => {
  for (const id of PUBLIC_ROUTE_IDS) {
    const a = publicAcknowledgement(id, 'req-1');
    assert.deepEqual(Object.keys(a).sort(), ['message', 'requestId']);
    assert.equal(JSON.stringify({ ...a, requestId: 'x' }), JSON.stringify({ ...publicAcknowledgement(id, 'req-2'), requestId: 'x' }));
    assert.doesNotMatch(a.message, /exist|not found|already|unknown|no account/i, `${id} message must not hint at account state`);
  }
});

test('verify and reset have one failure for unknown, expired, used and orphaned links; other routes have none', () => {
  for (const id of ['post_auth_email_verify', 'post_auth_password_reset']) {
    const f = publicFailure(id);
    assert.equal(f.status, 400);
    assert.equal(f.code, 'LINK_INVALID_OR_EXPIRED');
    assert.deepEqual(publicFailure(id), f);
  }
  for (const id of ['post_auth_customer_register', 'post_auth_email_resend', 'post_auth_password_forgot'])
    assert.throws(() => publicFailure(id), /no token failure/);
  assert.throws(() => publicAcknowledgement('post_auth_login', 'r'), /not a policed public route/);
});

test('the recommended numbers are what the review and contract say they are', () => {
  const P = PUBLIC_ROUTE_POLICY;
  const lim = (id, key) => P[id].limits.find((l) => l.key === key);
  assert.equal(lim('post_auth_customer_register', 'ip').max, 5);
  assert.equal(lim('post_auth_customer_register', 'email').max, 3);
  assert.equal(lim('post_auth_email_verify', 'ip').max, 10);
  assert.equal(lim('post_auth_email_resend', 'email').max, 3);
  assert.equal(P.post_auth_email_resend.cooldownSeconds, 60);
  assert.equal(P.post_auth_password_forgot.cooldownSeconds, 60);
  assert.equal(lim('post_auth_password_reset', 'ip').max, 10);
  assert.match(describeLimits('post_auth_email_resend'), /3 per hour per email address.*60 s.*Owner accepted these numbers/);
});

test('lifetime settings: 30 days purge is the owner number; the two link lifetimes were accepted by the owner; all are bounded', () => {
  const L = LIFETIME_SETTINGS;
  assert.equal(L.unverifiedRegistrationPurgeDays.default, 30);
  assert.equal(L.unverifiedRegistrationPurgeDays.source, 'owner');
  assert.equal(L.emailVerificationTtlMinutes.source, 'owner-accepted');
  assert.equal(L.passwordResetTtlMinutes.source, 'owner-accepted');
  for (const s of Object.values(L)) assert.ok(s.min >= 1 && s.default >= s.min && s.default <= s.max, s.env);
});

test('rate limiter: refuses after the budget, reports Retry-After, and recovers when the window ends', () => {
  let now = 1_000_000_000_000;
  const rl = createPublicRateLimiter({ clock: () => now });
  // the IP budget (5): five different addresses from one IP pass, the sixth is refused
  for (let i = 0; i < 5; i++)
    assert.equal(rl.check('post_auth_customer_register', { ip: 'ip-A', email: `mail-${i}` }).allowed, true, `attempt ${i + 1}`);
  assert.equal(rl.check('post_auth_customer_register', { ip: 'ip-A', email: 'mail-new' }).allowed, false);
  // the email budget (3): three different IPs for one address pass, the fourth is refused
  const r = createPublicRateLimiter({ clock: () => now });
  for (let i = 0; i < 3; i++) assert.equal(r.check('post_auth_customer_register', { ip: `ip-${i}`, email: 'mail-B' }).allowed, true);
  const refused = r.check('post_auth_customer_register', { ip: 'ip-fresh', email: 'mail-B' });
  assert.equal(refused.allowed, false);
  assert.equal(refused.retryAfterSeconds, 3600);
  now += 1800 * 1000;
  assert.equal(r.check('post_auth_customer_register', { ip: 'ip-fresh', email: 'mail-B' }).retryAfterSeconds, 1800);
  now += 1800 * 1000;
  assert.equal(r.check('post_auth_customer_register', { ip: 'ip-fresh', email: 'mail-B' }).allowed, true);
});

test('rate limiter: a refused attempt is not counted and a different caller is unaffected', () => {
  const now = 1_000_000_000_000;
  const rl = createPublicRateLimiter({ clock: () => now });
  for (let i = 0; i < 10; i++) assert.equal(rl.check('post_auth_email_verify', { ip: 'ip-X' }).allowed, true);
  for (let i = 0; i < 5; i++) assert.equal(rl.check('post_auth_email_verify', { ip: 'ip-X' }).allowed, false);
  assert.equal(rl.check('post_auth_email_verify', { ip: 'ip-Y' }).allowed, true);
  // limits are per operation: the same address on another route has its own budget
  assert.equal(rl.check('post_auth_password_reset', { ip: 'ip-X' }).allowed, true);
});

test('rate limiter: resend and forgot enforce the 60 s cooldown per email, whether or not the account exists', () => {
  let now = 1_000_000_000_000;
  const rl = createPublicRateLimiter({ clock: () => now });
  for (const id of ['post_auth_email_resend', 'post_auth_password_forgot']) {
    const who = { ip: `ip-${id}`, email: `mail-${id}` };
    assert.equal(rl.check(id, who).allowed, true);
    const second = rl.check(id, who);
    assert.equal(second.allowed, false, id);
    assert.equal(second.retryAfterSeconds, 60, id);
  }
  now += 60 * 1000;
  assert.equal(rl.check('post_auth_email_resend', { ip: 'ip-post_auth_email_resend', email: 'mail-post_auth_email_resend' }).allowed, true);
});

test('rate limiter: missing or empty subjects are a programming error, not an open door', () => {
  const rl = createPublicRateLimiter();
  assert.throws(() => rl.check('post_auth_customer_register', { ip: 'ip' }), /missing email subject/);
  assert.throws(() => rl.check('post_auth_email_verify', { ip: '' }), /missing ip subject/);
  assert.throws(() => rl.check('post_auth_login', { ip: 'ip' }), /not a policed public route/);
});

test('rate limiter: attempts refused by the email limit do not use up the IP budget of the caller who made them', () => {
  const now = 1_000_000_000_000;
  const rl = createPublicRateLimiter({ clock: () => now });
  for (let i = 0; i < 3; i++) assert.equal(rl.check('post_auth_customer_register', { ip: `ip-${i}`, email: 'mail-C' }).allowed, true);
  for (let i = 0; i < 5; i++) assert.equal(rl.check('post_auth_customer_register', { ip: 'ip-Z', email: 'mail-C' }).allowed, false);
  // ip-Z has made five refused attempts and no accepted one: all five of its own budget are still there
  for (let i = 0; i < 5; i++)
    assert.equal(rl.check('post_auth_customer_register', { ip: 'ip-Z', email: `mail-fresh-${i}` }).allowed, true, `fresh ${i}`);
  assert.equal(rl.check('post_auth_customer_register', { ip: 'ip-Z', email: 'mail-fresh-x' }).allowed, false);
});
