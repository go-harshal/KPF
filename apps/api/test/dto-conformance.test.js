// The shapes the services build for responses, checked against the v1.1 contract WITHOUT a database: each mapper is fed a realistic
// stored document and the result is wrapped exactly as the router wraps it, then validated for the operation that returns it.
// The database-backed suite repeats this over real HTTP (accounts.integration.test.js, last test); this file keeps the same
// check running on a machine with no MongoDB, so a mapper that drifts from the contract fails here first.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { createResponseChecker } from '../src/http/response-conformance.js';
import { createAuthService, toUserResource } from '../src/services/auth-service.js';
import { toSessionResource } from '../src/services/session-service.js';
import { toCashResource } from '../src/services/bank-number-service.js';
import { loadEnv } from '../src/config/env.js';

const checker = createResponseChecker();
const wrap = (data) => ({ data, requestId: 'req-1' });
const verdict = (operationId, status, body, contentType = 'application/json') =>
  checker.check({ operationId, status, contentType, body: JSON.parse(JSON.stringify(body)), hasBody: true });

const now = new Date('2026-12-08T10:00:00Z');
const customer = {
  _id: new ObjectId(),
  fullName: 'Test Person',
  email: 'person@example.test',
  mobile: '9876543210',
  accountStatus: 'ACTIVE',
  managementRole: null,
  createdAt: now,
  updatedAt: now,
};
const manager = { ...customer, _id: new ObjectId(), managementRole: 'SUPER_ADMIN' };

test('UserResource from a stored customer and from a stored management user', () => {
  assert.deepEqual(verdict('post_admin_users_id_mfa_reset', 200, wrap(toUserResource(customer))), []);
  assert.deepEqual(verdict('post_admin_users_id_mfa_reset', 200, wrap(toUserResource(manager))), []);
});

test('AuthSessionResource for a mobile sign-in, with and without the activation-only flags', () => {
  const env = loadEnv({ NODE_ENV: 'test' });
  const auth = createAuthService({ db: { collection: () => ({}) }, config: env });
  const created = { accessToken: 'a'.repeat(43), refreshToken: 'r'.repeat(43), expiresInSeconds: 900, sessionId: new ObjectId() };
  assert.deepEqual(verdict('post_auth_login', 200, wrap(auth.sessionResource(customer, created))), []);
  const adminCreated = { accessToken: 'a'.repeat(43), expiresInSeconds: 1800, sessionId: new ObjectId() };
  const login = {
    resultType: 'AUTHENTICATED',
    session: auth.sessionResource(manager, adminCreated, { mfaRequired: true, activationOnly: true }),
  };
  assert.deepEqual(verdict('post_auth_admin_login', 200, wrap(login)), []);
  const challenge = { resultType: 'MFA_CHALLENGE', challenge: { challengeId: 'c1', methods: ['TOTP'], expiresAt: now.toISOString() } };
  assert.deepEqual(verdict('post_auth_admin_login', 200, wrap(challenge)), []);
});

test('SessionResource page: a signed-in device row and a row with no last-seen time', () => {
  const row = {
    _id: new ObjectId(),
    createdAt: now,
    idleExpiresAt: new Date(now.getTime() + 3600e3),
    absoluteExpiresAt: new Date(now.getTime() + 86400e3),
    deviceName: 'Pixel',
    lastSeenAt: now,
  };
  const bare = { ...row, _id: new ObjectId(), deviceName: undefined, lastSeenAt: undefined };
  const page = { items: [toSessionResource(row, row._id), toSessionResource(bare, row._id)], nextCursor: null, requestId: 'req-1' };
  assert.deepEqual(verdict('get_me_sessions', 200, page), []);
});

test('CashCollectionResource: counter cash waiting for a bank number, and one with the number recorded', () => {
  const entry = {
    _id: new ObjectId(),
    status: 'APPROVED',
    amountPaise: 150000,
    approvalMode: 'WAIVED_SUPER_ADMIN_COUNTER',
    reconciliationStatus: 'AWAITING_BANK_NUMBER',
    version: 1,
    invoiceId: new ObjectId(),
    collectedBy: { id: new ObjectId(), displayName: 'Super Admin' },
    receiptReference: 'R-123',
  };
  const op = 'post_admin_cash_collections_id_bank_transaction_number';
  assert.deepEqual(verdict(op, 200, wrap(toCashResource(entry))), []);
  const recorded = {
    ...entry,
    reconciliationStatus: 'BANK_NUMBER_RECORDED',
    bankTransactionNumber: 'UTR123456789',
    bankNumberRecordedAt: now,
    version: 2,
  };
  assert.deepEqual(verdict(op, 200, wrap(toCashResource(recorded))), []);
});

test('the check is not blind: a field the contract does not declare is reported by name, not by value', () => {
  const out = verdict('post_admin_users_id_mfa_reset', 200, wrap({ ...toUserResource(customer), passwordHash: 'must-never-appear' }));
  assert.equal(out.length, 1);
  assert.match(JSON.stringify(out), /passwordHash/);
  assert.ok(!JSON.stringify(out).includes('must-never-appear'));
});
