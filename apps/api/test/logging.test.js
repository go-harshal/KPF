import test from 'node:test';
import assert from 'node:assert/strict';
import { authz, publicRoutes, authRouteLimits } from '@kpf/shared';
import { createApp } from '../src/app.js';
import { createBodyValidators } from '../src/http/validators.js';
import { createLogger, describeError, securityEvent } from '../src/logging/logger.js';
import { LIMITS, redact, redactString } from '../src/logging/redact.js';
import { looksLikeSecretName } from '../src/security/secret-names.js';
import { assertNoSecrets } from '../src/db/audit.js';

const TOKEN = 'Zk3vQ9xT2mLp7WcN4bRy8HdA6sUe1JfGoXiVtKq5Mn0';

// ---- redaction ------------------------------------------------------------------------------------------------------------

test('redact: a secret-looking field name loses its value, at any depth and in arrays', () => {
  const out = redact({
    password: 'hunter2 hunter2',
    nested: { accessToken: TOKEN, ok: 'fine', list: [{ otp: '123456' }, { authorization: 'Bearer abc' }] },
    Cookie: 'a=b',
    api_key: 'k',
    newPassword: 'x',
  });
  assert.equal(out.password, '[redacted]');
  assert.equal(out.nested.accessToken, '[redacted]');
  assert.equal(out.nested.ok, 'fine');
  assert.equal(out.nested.list[0].otp, '[redacted]');
  assert.equal(out.nested.list[1].authorization, '[redacted]');
  assert.equal(out.Cookie, '[redacted]');
  assert.equal(out.api_key, '[redacted]');
  assert.equal(out.newPassword, '[redacted]');
});

test('redact: one rule decides what a secret name is, for the audit writer and for the log', () => {
  for (const name of ['password', 'refreshToken', 'x-api-key', 'Authorization', 'recoveryCode', 'cardNumber', 'otp', 'CVV', 'pan'])
    assert.equal(looksLikeSecretName(name), true, name);
  for (const name of ['requestId', 'userId', 'status', 'panel', 'company']) assert.equal(looksLikeSecretName(name), false, name);
  assert.throws(() => assertNoSecrets({ a: { refreshToken: 'x' } }), /looks like a secret/);
  assert.doesNotThrow(() => assertNoSecrets({ a: { status: 'x' } }));
});

test('redact: emails, mobile numbers, bearer headers and token-shaped strings are masked inside any text', () => {
  const text = redactString(`login for Owner.Name@Example.in from +919876543210 or 9876543210 sent Bearer ${TOKEN} and ${TOKEN}`);
  assert.ok(!text.includes('Owner.Name'), text);
  assert.ok(text.includes('O***@Example.in'), text);
  assert.ok(!text.includes('98765432'), text);
  assert.ok(text.includes('XXXXXX3210'), text);
  assert.ok(!text.includes(TOKEN), text);
  assert.ok(text.includes('Bearer [redacted]'), text);
});

test('redact: request ids, uuids, database ids and short numbers stay readable', () => {
  const uuid = '3f2b8c1e-5a47-4d9a-9c1e-0b6d2f7a8e11';
  const id = '507f1f77bcf86cd799439011';
  assert.equal(redactString(uuid), uuid);
  assert.equal(redact({ userId: id }).userId, id);
  assert.equal(redactString('amount 150000 paise, status 401'), 'amount 150000 paise, status 401');
  assert.equal(redact({ n: 12, b: true, z: null }).n, 12);
});

test('redact: never throws, and bounds depth, keys, array length and string length', () => {
  const cyc = { a: 1 };
  cyc.self = cyc;
  assert.doesNotThrow(() => redact(cyc));
  assert.ok(JSON.stringify(redact(cyc)).includes('[too deep]'));
  const bomb = {
    get boom() {
      throw new Error('nope');
    },
    ok: 1,
  };
  assert.equal(redact(bomb).boom, '[unreadable]');
  assert.equal(redact(bomb).ok, 1);
  const proxy = new Proxy(
    {},
    {
      ownKeys() {
        throw new Error('nope');
      },
    },
  );
  assert.equal(redact(proxy), '[unreadable]');
  assert.equal(redact(Array.from({ length: 100 }, (_, i) => i)).length, LIMITS.items + 1);
  const many = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`k${i}`, i]));
  assert.ok(Object.keys(redact(many)).length <= LIMITS.keys + 1);
  assert.ok(redactString('x'.repeat(5000)).length < LIMITS.string + 20);
  assert.equal(redact(Buffer.from('secret bytes')), '[binary 12 bytes]');
  assert.equal(redact(10n), '10');
  assert.equal(
    redact(() => 1),
    '[unsupported]',
  );
  assert.deepEqual(redact(new Error('contains victim@example.in')), { name: 'Error', code: undefined });
});

// ---- the logger -----------------------------------------------------------------------------------------------------------

const capture = () => {
  const lines = [];
  return { lines, write: (l) => lines.push(l), last: () => JSON.parse(lines.at(-1)) };
};

test('logger: one JSON object per line, time and service from the logger, reserved fields cannot be overridden', () => {
  const c = capture();
  const log = createLogger({ write: c.write, clock: () => new Date('2026-12-08T10:00:00Z'), service: 'kpf-test' });
  log('info', { message: 'hello', time: 'forged', level: 'debug', service: 'forged', requestId: 'req-12345678' });
  assert.equal(c.lines.length, 1);
  assert.ok(c.lines[0].endsWith('\n') && c.lines[0].trim().split('\n').length === 1);
  assert.deepEqual(c.last(), {
    time: '2026-12-08T10:00:00.000Z',
    level: 'info',
    service: 'kpf-test',
    message: 'hello',
    requestId: 'req-12345678',
  });
  log('nonsense', { a: 1 });
  assert.equal(c.last().level, 'info');
});

test('logger: a newline in a value cannot start a fake log line, and secrets never reach the line', () => {
  const c = capture();
  const log = createLogger({ write: c.write });
  log('warn', {
    message: 'bad\n{"level":"error","message":"forged"}',
    password: 'hunter2hunter2',
    who: 'a.person@example.in',
    req: 'Bearer ' + TOKEN,
  });
  assert.equal(c.lines.length, 1);
  assert.equal(c.lines[0].trim().split('\n').length, 1, 'still one line');
  assert.ok(!c.lines[0].includes('hunter2') && !c.lines[0].includes('a.person@') && !c.lines[0].includes(TOKEN));
});

test('logger: an oversized line is cut down, a failing writer or odd input never throws', () => {
  const c = capture();
  const log = createLogger({ write: c.write });
  log('info', { message: 'm', blob: Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`k${i}`, 'v'.repeat(400)])) });
  assert.ok(Buffer.byteLength(c.lines[0]) <= 8 * 1024 + 64);
  const broken = createLogger({
    write: () => {
      throw new Error('disk full');
    },
  });
  assert.doesNotThrow(() => broken('error', { message: 'x' }));
  for (const odd of [null, undefined, 'plain text', 42, [1, 2]]) assert.doesNotThrow(() => log('info', odd), String(odd));
});

test('logger: a request id of safe characters is kept whole even when it is long enough to look like a token', () => {
  const c = capture();
  createLogger({ write: c.write })('info', { requestId: 'abcdefghijklmnopqrstuvwxyz0123456789ABCD' });
  assert.equal(c.last().requestId, 'abcdefghijklmnopqrstuvwxyz0123456789ABCD');
});

test('security events carry the security tag and nothing sends an alert', () => {
  const c = capture();
  securityEvent(createLogger({ write: c.write }), 'auth.account_locked', { userId: '507f1f77bcf86cd799439011' });
  assert.equal(c.last().category, 'security');
  assert.equal(c.last().event, 'auth.account_locked');
  assert.equal(c.last().level, 'warn');
});

test('describeError: a database error is described by name and code only, so a quoted stored value cannot leak', () => {
  const dup = Object.assign(new Error('E11000 duplicate key error ... dup key: { emailKey: "victim@example.in" }'), {
    name: 'MongoServerError',
    code: 11000,
  });
  const d = describeError(dup);
  assert.equal(d.errorName, 'MongoServerError');
  assert.equal(d.errorCode, 11000);
  assert.equal(d.message, undefined);
  assert.ok(!JSON.stringify(d).includes('victim@example.in'));
  const plain = describeError(new TypeError('audit field x is required'));
  assert.equal(plain.message, 'audit field x is required');
  assert.ok(Array.isArray(plain.where) && plain.where.length <= 5);
  assert.deepEqual(describeError(undefined).errorName, 'Error');
});

// ---- the access log and the error handler, through the real app -----------------------------------------------------------

const authorizer = authz.createAuthorizer({ stepUpMaxAgeSeconds: 86400, criticalStepUpMaxAgeSeconds: 900 });
const policy = { ...publicRoutes.PUBLIC_ROUTE_POLICY, ...authRouteLimits.AUTH_ATTEMPT_POLICY };
const resolvePrincipal = async (req) => {
  const raw = req.headers['x-test-principal'];
  return { principal: raw ? JSON.parse(raw) : { kind: 'anonymous' }, csrfOk: true };
};
const limiter = (() => {
  const inner = publicRoutes.createPublicRateLimiter({ policy });
  return { check: async (id, subjects) => inner.check(id, subjects) };
})();
const SA = {
  kind: 'management',
  id: 'sa1',
  role: 'SUPER_ADMIN',
  status: 'active',
  mfaRequired: true,
  mfaVerified: true,
  recentAuthAt: Date.now(),
  grants: [],
  denies: [],
};

async function withApp(handlers, run) {
  const c = capture();
  const app = createApp({
    log: createLogger({ write: c.write, service: 'kpf-test' }),
    operations: { handlers, authorizer, resolvePrincipal, validators: createBodyValidators(), limiter },
  });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  try {
    await run(base, c);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}
const entries = (c) => c.lines.map((l) => JSON.parse(l));
const waitForLines = async (c, n) => {
  for (let i = 0; i < 50 && c.lines.length < n; i++) await new Promise((r) => setTimeout(r, 10));
};

test('access log: one line per request with the operation, status, time, address and actor; never a query string or a header', async () => {
  await withApp({}, async (base, c) => {
    const r = await fetch(`${base}/health?token=${TOKEN}&email=victim@example.in`, {
      headers: { authorization: `Bearer ${TOKEN}`, cookie: `__Host-kpf_admin=${TOKEN}`, 'x-request-id': 'req-abcdef12' },
    });
    await r.text();
    await waitForLines(c, 1);
    assert.equal(c.lines.length, 1);
    const line = entries(c)[0];
    assert.equal(line.category, 'access');
    assert.equal(line.operationId, 'get_health');
    assert.equal(line.status, 200);
    assert.equal(line.method, 'GET');
    assert.equal(line.requestId, 'req-abcdef12');
    assert.equal(typeof line.durationMs, 'number');
    assert.ok(line.ip);
    assert.equal(line.actorKind, 'anonymous');
    const raw = c.lines[0];
    assert.ok(!raw.includes(TOKEN) && !raw.includes('victim@') && !raw.includes('token='), 'no query string, header or cookie value');
  });
});

test('access log: refusals are tagged as security events, with the actor as an id and a role only', async () => {
  await withApp({}, async (base, c) => {
    const anon = await fetch(`${base}/admin/users`);
    await anon.text();
    const wrong = await fetch(`${base}/admin/users`, {
      headers: {
        'x-test-principal': JSON.stringify({
          kind: 'customer',
          id: 'c1',
          role: 'CUSTOMER',
          status: 'active',
          grants: [],
          denies: [],
          secretField: TOKEN,
        }),
      },
    });
    await wrong.text();
    const missing = await fetch(`${base}/no/such/route`);
    await missing.text();
    await waitForLines(c, 3);
    const [a, w, m] = entries(c);
    assert.equal(a.status, 401);
    assert.equal(a.category, 'security');
    assert.equal(a.event, 'access.refused');
    assert.equal(w.status, 403);
    assert.equal(w.actorKind, 'customer');
    assert.equal(w.actorId, 'c1');
    assert.equal(w.actorRole, 'CUSTOMER');
    assert.ok(!c.lines[1].includes(TOKEN), 'nothing else of the principal is logged');
    assert.equal(m.status, 404);
    assert.equal(m.operationId, 'unmatched');
    assert.equal(m.category, 'access');
  });
});

test('a 500 is logged by error name and code, never with the stored value a database error quotes, and the client sees no detail', async () => {
  const boom = Object.assign(new Error('E11000 duplicate key ... dup key: { emailKey: "victim@example.in", mobileKey: "9876543210" }'), {
    name: 'MongoServerError',
    code: 11000,
  });
  await withApp(
    {
      get_me_sessions: {
        handle: async () => {
          throw boom;
        },
      },
    },
    async (base, c) => {
      const r = await fetch(`${base}/me/sessions`, { headers: { 'x-test-principal': JSON.stringify(SA) } });
      const text = await r.text();
      assert.equal(r.status, 500);
      assert.ok(!text.includes('victim') && !text.includes('E11000'), 'the client sees no detail');
      await waitForLines(c, 2);
      const all = c.lines.join('');
      assert.ok(!all.includes('victim@example.in') && !all.includes('9876543210') && !all.includes('emailKey'), all);
      const failed = entries(c).find((l) => l.event === 'request.failed');
      assert.equal(failed.errorName, 'MongoServerError');
      assert.equal(failed.errorCode, 11000);
      assert.equal(failed.level, 'error');
      const access = entries(c).find((l) => l.category === 'access');
      assert.equal(access.status, 500);
      assert.equal(access.level, 'error');
    },
  );
});

test('P1-764 a long operation name stays readable in the operationId field, and a token there or elsewhere does not', () => {
  const name = 'post_admin_assets_upload_intents';
  const token = 'a'.repeat(43);
  const out = redact({ operationId: name, other: name, nested: { operationId: token } });
  assert.equal(out.operationId, name);
  assert.equal(out.other, '[token]');
  assert.equal(out.nested.operationId, '[token]');
});
