// Pure tests of the "my sessions" rules that need no database (the database behaviour is in accounts.integration.test.js).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ObjectId } from 'mongodb';
import { decodeCursor, encodeCursor, parseLimit, toSessionResource } from '../src/services/session-service.js';

test('sessions: limit defaults to 25 and only 1..100 whole numbers are accepted', () => {
  assert.equal(parseLimit(undefined), 25);
  assert.equal(parseLimit('1'), 1);
  assert.equal(parseLimit('100'), 100);
  for (const bad of ['0', '101', '-1', '1.5', 'abc', '', '1e2', ' 5', ['5', '6'], 5, null])
    assert.throws(
      () => parseLimit(bad),
      (e) => e.status === 422 && e.code === 'VALIDATION_ERROR',
      String(bad),
    );
});

test('sessions: a cursor round-trips, and anything forged or malformed is refused with 400', () => {
  const row = { _id: new ObjectId(), createdAt: new Date('2026-12-08T10:00:00.123Z') };
  const c = decodeCursor(encodeCursor(row));
  assert.equal(c.t.getTime(), row.createdAt.getTime());
  assert.equal(String(c.i), String(row._id));
  const forge = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
  for (const bad of [
    '',
    'not-base64-json!!',
    forge('plain text'),
    forge({ t: 'x', i: String(row._id) }),
    forge({ t: -1, i: String(row._id) }),
    forge({ t: 1.5, i: String(row._id) }),
    forge({ t: 1, i: 'nothex' }),
    forge({ t: 1, i: { $ne: null } }),
    forge({ t: { $gt: 0 }, i: String(row._id) }),
    'a'.repeat(300),
    ['x'],
    undefined,
  ])
    assert.throws(
      () => decodeCursor(bad),
      (e) => e.status === 400 && e.code === 'INVALID_CURSOR',
      String(bad).slice(0, 30),
    );
});

test('sessions: the listed form carries no token, hash or address, marks the current session and leaves empty fields out', () => {
  const id = new ObjectId();
  const row = {
    _id: id,
    userId: new ObjectId(),
    accessHash: 'a'.repeat(64),
    refreshHash: 'b'.repeat(64),
    previousRefreshHash: 'c'.repeat(64),
    familyId: 'fam',
    deviceName: 'Phone one',
    createdAt: new Date('2026-12-01T00:00:00Z'),
    lastSeenAt: new Date('2026-12-02T00:00:00Z'),
    idleExpiresAt: new Date('2026-12-10T00:00:00Z'),
    absoluteExpiresAt: new Date('2026-12-05T00:00:00Z'),
  };
  const r = toSessionResource(row, id);
  assert.deepEqual(r, {
    id: String(id),
    createdAt: '2026-12-01T00:00:00.000Z',
    expiresAt: '2026-12-05T00:00:00.000Z', // the earlier of the idle and the absolute limit
    current: true,
    deviceName: 'Phone one',
    lastSeenAt: '2026-12-02T00:00:00.000Z',
  });
  // without the id, which is random hex and can contain 'aaaa' or 'cccc' by chance
  const text = JSON.stringify({ ...r, id: undefined });
  for (const secret of ['aaaa', 'bbbb', 'cccc', 'fam', String(row.userId)]) assert.ok(!text.includes(secret), secret);
  const bare = toSessionResource({ ...row, deviceName: null, lastSeenAt: null }, new ObjectId());
  assert.equal(bare.current, false);
  assert.ok(!('deviceName' in bare) && !('lastSeenAt' in bare));
});

test('sessions: the "no such session" owner is a non-empty value that cannot be a person id (the engine refuses an empty one with 403)', async () => {
  const { NO_OWNER } = await import('../src/services/session-service.js');
  assert.equal(typeof NO_OWNER, 'string');
  assert.ok(NO_OWNER.length > 0);
  assert.ok(!/^[0-9a-f]{24}$/i.test(NO_OWNER));
});

test('mfa reset: the audit payload passes the audit module secret check and holds counts and facts only', async () => {
  const { resetAuditPayload } = await import('../src/services/mfa-reset-service.js');
  const { assertNoSecrets } = await import('../src/db/audit.js');
  const p = resetAuditPayload({ unusedBackups: 10, sessionsEnded: 2, via: 'API' });
  assertNoSecrets(p.before);
  assertNoSecrets(p.after);
  assert.deepEqual(p, { before: { mfaEnrolled: true, unusedBackups: 10 }, after: { mfaEnrolled: false, sessionsEnded: 2, via: 'API' } });
});
