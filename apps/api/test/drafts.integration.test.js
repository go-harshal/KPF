// Marketing-assisted drafts (create, change, list) over real HTTP against the composed app and a real MongoDB replica set.
// Locally these SKIP when MONGODB_URI is unset. In CI (KPF_REQUIRE_DB=1) a missing database fails instead of skipping.
import test, { describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { once } from 'node:events';
import { ObjectId } from 'mongodb';
import { totp } from '@kpf/shared';
import { loadEnv } from '../src/config/env.js';
import { connect } from '../src/db/client.js';
import { ensureCollections } from '../src/db/indexes.js';
import { buildApp } from '../src/compose.js';
import { createConformanceMiddleware } from '../src/http/response-conformance.js';
import { createLogger } from '../src/logging/logger.js';
import { hashPassword } from '../src/security/passwords.js';

const URI = process.env.MONGODB_URI;
if (process.env.KPF_REQUIRE_DB === '1' && !URI) {
  test('MongoDB integration tests must not be skipped in CI', () => assert.fail('KPF_REQUIRE_DB=1 but MONGODB_URI is not set'));
}

const MANAGER_PASSWORD = 'general manager pass 4455';
const placeId = (n) => n.toString(16).padStart(24, '0');
const PIN_ID = placeId(5);
const UNSERVED_PIN_ID = placeId(6);
const DAY = 86400000;

describe('Marketing drafts on a real replica set', { skip: URI ? false : 'MONGODB_URI not set' }, () => {
  let ctx;
  let dbName;
  let server;
  let base;
  let env;
  let ipCounter = 10;
  const conformance = createConformanceMiddleware();
  const staff = {};
  const logLines = [];
  const log = createLogger({ write: (line) => logLines.push(line), service: 'kpf-test' });

  before(async () => {
    assert.notEqual(process.env.NODE_ENV, 'production', 'never run integration tests against production');
    dbName = `kpf_test_${crypto.randomBytes(6).toString('hex')}`;
    ctx = await connect({ uri: URI, dbName, appName: 'kpf-test-drafts' });
    await ensureCollections(ctx.db);
    env = loadEnv({ NODE_ENV: 'test', TRUST_PROXY_HOPS: '1' });
    // The place master starts empty in real life; the registration check is stood in for, as in onboarding.integration.test.js.
    const geography = {
      resolveServiceableAddress: async (address) =>
        address.pinCodeId === PIN_ID
          ? {
              pinCode: '999999',
              stateName: 'Test State',
              districtName: 'Test District',
              talukaName: 'Test Taluka',
              villageCityName: 'Test Town',
            }
          : null,
    };
    const app = buildApp({ env, db: ctx.db, client: ctx.client, geography, version: 'test', responseCheck: conformance.middleware, log });
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    base = `http://127.0.0.1:${server.address().port}/api/v1`;
    for (const role of ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING']) staff[role] = await signedInManager(role);
    staff.MARKETING2 = await signedInManager('MARKETING');
    const now = new Date();
    for (const place of [PIN_ID, UNSERVED_PIN_ID])
      await ctx.db.collection('geoNodes').insertOne({
        _id: new ObjectId(place),
        type: 'PIN_CODE',
        code: place === PIN_ID ? '999999' : '888888',
        parentId: new ObjectId(),
        nameEn: `PIN ${place.slice(-1)}`,
        nameHi: 'पिन',
        active: true,
        sortOrder: 0,
        version: 1,
        createdAt: now,
        updatedAt: now,
      });
    // Both Marketing users may work in both places; the second one is the "someone else" of the tests.
    for (const who of [staff.MARKETING, staff.MARKETING2])
      await ctx.db.collection('marketingPinAssignments').insertOne({
        marketingUserId: new ObjectId(who.id),
        pinCodeIds: [new ObjectId(PIN_ID), new ObjectId(UNSERVED_PIN_ID)],
        effectiveFrom: new Date(Date.now() - DAY),
        effectiveTo: null,
        assignedBy: new ObjectId(staff.SUPER_ADMIN.id),
        active: true,
        version: 1,
        createdAt: now,
        updatedAt: now,
      });
  });
  after(async () => {
    if (server) await new Promise((r) => server.close(r));
    if (!ctx) return;
    if (dbName.startsWith('kpf_test_')) await ctx.db.dropDatabase();
    await ctx.close();
  });

  const newIp = () => `10.4.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;
  async function call(method, path, { body, token, headers = {} } = {}) {
    const res = await fetch(base + path, {
      method,
      headers: {
        'X-Forwarded-For': newIp(),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    if (res.status >= 500) console.error(`SERVER ERROR on ${method} ${path}:\n${logLines.slice(-6).join('\n')}`);
    let json;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = { raw: text };
    }
    return { status: res.status, json, headers: res.headers };
  }
  const rand = (n) => crypto.randomBytes(n).toString('hex');
  const users = () => ctx.db.collection('users');
  const audit = (action, targetId) => ctx.db.collection('auditEvents').find({ action, targetId }).toArray();

  async function signedInManager(role) {
    const email = `${role.toLowerCase()}-${rand(4)}@example.test`;
    const { insertedId } = await users().insertOne({
      principalType: 'MANAGEMENT',
      fullName: `Test ${role}`,
      email,
      emailKey: email,
      emailVerifiedAt: new Date(),
      passwordHash: await hashPassword(MANAGER_PASSWORD),
      managementRole: role,
      accountStatus: 'ACTIVE',
      failedLoginCount: 0,
      lockedUntil: null,
      lastLoginAt: null,
      authVersion: 1,
      mfaRequired: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const login = await call('POST', '/auth/admin/login', { body: { email, password: MANAGER_PASSWORD, deviceName: 'office pc' } });
    assert.equal(login.status, 200, JSON.stringify(login.json));
    const token = login.json.data.session.accessToken;
    const enrol = await call('POST', '/auth/admin/mfa/enrol', { token, body: { factor: 'TOTP' } });
    const confirm = await call('POST', '/auth/admin/mfa/confirm', {
      token,
      body: { challengeId: enrol.json.data.challengeId, code: totp.totp(enrol.json.data.provisioning.secret, Date.now()) },
    });
    assert.equal(confirm.status, 200, JSON.stringify(confirm.json));
    return { id: String(insertedId), email, token };
  }

  const profiles = () => ctx.db.collection('customerProfiles');
  const mobile = () => `9${String(crypto.randomInt(0, 1e9)).padStart(9, '0')}`;
  const draftBody = (over = {}) => ({
    customerData: { fullName: 'Ravi Patel', mobile: mobile(), email: `ravi-${rand(4)}@example.test`, businessName: 'Patel Poultry' },
    requestedCustomerTypes: ['TRADER'],
    address: {
      stateId: placeId(1),
      districtId: placeId(2),
      talukaId: placeId(3),
      villageCityId: placeId(4),
      pinCodeId: PIN_ID,
      addressLine1: 'Shop 4, Market Road',
    },
    marketingPinCodeId: PIN_ID,
    ...over,
  });
  const create = (body, who = 'MARKETING') => call('POST', '/admin/onboarding/drafts', { body, token: staff[who]?.token });
  const patch = (id, body, ifMatch, who = 'MARKETING') =>
    call('PATCH', `/admin/onboarding/drafts/${id}`, {
      body,
      token: staff[who].token,
      headers: ifMatch === undefined ? {} : { 'If-Match': ifMatch },
    });
  const decide = (who, id, action, body) =>
    call('POST', `/admin/onboarding/${id}/${action}`, {
      token: staff[who].token,
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      body,
    });

  test('a Marketing user saves a draft in an assigned PIN code: no password, no consent, not in the review queue, one audit event', async () => {
    const body = draftBody();
    const r = await create(body);
    assert.equal(r.status, 201, JSON.stringify(r.json));
    assert.equal(r.headers.get('etag'), '"1"');
    const d = r.json.data;
    assert.equal(d.status, 'DRAFT');
    assert.equal(d.customer.status, 'DRAFT');
    assert.equal(d.marketingOwner.id, staff.MARKETING.id);
    assert.equal(JSON.stringify(r.json).includes(body.customerData.mobile), false, 'the full mobile number is never returned');
    const user = await users().findOne({ _id: new ObjectId(d.id) });
    assert.equal(user.accountStatus, 'DRAFT');
    assert.equal(user.mobileKey, body.customerData.mobile, 'the mobile number is reserved from the first save');
    assert.equal(user.passwordHash ?? null, null, 'no password: the Marketing user never knows or types one');
    assert.equal(
      await ctx.db.collection('consentRecords').countDocuments({ userId: user._id }),
      0,
      'the customer gives consent themselves, later',
    );
    const profile = await profiles().findOne({ userId: user._id });
    assert.equal(profile.approval.status, 'DRAFT');
    assert.equal(String(profile.createdByMarketingUserId), staff.MARKETING.id);
    assert.equal(String(profile.createdByUserId), staff.MARKETING.id);
    assert.equal(await ctx.db.collection('customerAddresses').countDocuments({ customerUserId: user._id, pinCode: '999999' }), 1);
    const events = await audit('onboarding.draft.create', d.id);
    assert.equal(events.length, 1);
    assert.equal(events[0].before, null);
    assert.equal(events[0].after.status, 'DRAFT');
    assert.equal(JSON.stringify(events[0]).includes(body.customerData.mobile), false, 'the audit event holds the masked number only');
    // Never in the review queue, in any state the queue can show.
    for (const status of ['PENDING_APPROVAL', 'ACTIVE', 'REJECTED']) {
      const q = await call('GET', `/admin/onboarding?status=${status}&limit=100`, { token: staff.GENERAL_MANAGER.token });
      assert.equal(q.status, 200, JSON.stringify(q.json));
      assert.equal(
        q.json.items.some((x) => x.id === d.id),
        false,
        status,
      );
    }
    assert.equal((await call('GET', '/admin/onboarding?status=DRAFT', { token: staff.GENERAL_MANAGER.token })).status, 422);
    // The customer cannot sign in with a draft's details: it has no session and no password.
    const login = await call('POST', '/auth/login', {
      body: { identifier: body.customerData.email, password: 'whatever password 12345', deviceName: 'phone' },
    });
    assert.equal(login.status, 401);
  });

  test('a draft cannot name a photograph that the person saving it did not upload (SEC-063, D-0303)', async () => {
    const theirs = (
      await ctx.db
        .collection('fileAssets')
        .insertOne(
          { ownerId: new ObjectId(), ownerType: 'CUSTOMER', purpose: 'PROFILE_IMAGE', status: 'AVAILABLE', displayName: 'x.jpg' },
          { bypassDocumentValidation: true },
        )
    ).insertedId;
    const withPhoto = (id) => {
      const body = draftBody();
      return { ...body, customerData: { ...body.customerData, profileImageAssetId: String(id) } };
    };
    const refused = await create(withPhoto(theirs));
    assert.equal(refused.status, 422, JSON.stringify(refused.json));
    const first = await create(draftBody());
    const changed = await patch(first.json.data.id, withPhoto(theirs), '"1"');
    assert.equal(changed.status, 422, JSON.stringify(changed.json));
    const mine = (
      await ctx.db.collection('fileAssets').insertOne(
        {
          ownerId: new ObjectId(staff.MARKETING.id),
          ownerType: 'MANAGEMENT',
          purpose: 'PROFILE_IMAGE',
          status: 'AVAILABLE',
          displayName: 'y.jpg',
        },
        { bypassDocumentValidation: true },
      )
    ).insertedId;
    assert.equal((await create(withPhoto(mine))).status, 201, 'a picture the staff member uploaded is accepted');
  });

  test('who may create a draft, and where', async () => {
    assert.equal((await create(draftBody(), 'ASSISTANT_MANAGER')).status, 403);
    assert.equal((await call('POST', '/admin/onboarding/drafts', { body: draftBody() })).status, 401);
    const gm = await create(draftBody(), 'GENERAL_MANAGER');
    assert.equal(gm.status, 201, JSON.stringify(gm.json));
    assert.equal(gm.json.data.marketingOwner, undefined, 'a General Manager draft has no Marketing owner');
    assert.equal((await create(draftBody(), 'SUPER_ADMIN')).status, 201);
    // Marketing: a PIN code that is not assigned to them (placeId(77) is in nobody's assignment).
    const unassigned = await create(
      draftBody({ address: { ...draftBody().address, pinCodeId: placeId(77) }, marketingPinCodeId: placeId(77) }),
    );
    assert.equal(unassigned.status, 403, JSON.stringify(unassigned.json));
    assert.equal(unassigned.json.code, 'SCOPE_DENIED');
    // The two PIN codes of the contract must agree; an assigned PIN in one and an unassigned one in the other is no way round.
    const mismatch = await create(draftBody({ marketingPinCodeId: UNSERVED_PIN_ID }));
    assert.equal(mismatch.status, 422, JSON.stringify(mismatch.json));
    // Assigned, but the farm does not serve it.
    const unserved = await create(
      draftBody({ address: { ...draftBody().address, pinCodeId: UNSERVED_PIN_ID }, marketingPinCodeId: UNSERVED_PIN_ID }),
    );
    assert.equal(unserved.status, 422, JSON.stringify(unserved.json));
    assert.equal(unserved.json.code, 'PIN_NOT_SERVICEABLE');
  });

  test('the body is held to the limits of the database, and the same mobile number or email cannot be drafted twice', async () => {
    const bad = (customerData) => create(draftBody({ customerData: { ...draftBody().customerData, ...customerData } }));
    for (const customerData of [
      { fullName: 'x'.repeat(121) },
      { businessName: 'B' },
      { gstin: '24AAAAA0000A1Z' },
      { mobile: '12345' },
      { email: 'nope' },
      { alternateMobile: '1' },
    ]) {
      const r = await bad(customerData);
      assert.equal(r.status, 422, JSON.stringify([customerData, r.json]));
    }
    assert.equal((await create(draftBody({ requestedCustomerTypes: [] }))).status, 422);
    assert.equal((await create(draftBody({ extra: 1 }))).status, 422);
    const first = draftBody();
    assert.equal((await create(first)).status, 201);
    const sameMobile = await create(
      draftBody({ customerData: { ...draftBody().customerData, mobile: `+91${first.customerData.mobile}` } }),
    );
    assert.equal(sameMobile.status, 409, JSON.stringify(sameMobile.json));
    assert.equal(sameMobile.json.code, 'DRAFT_DETAILS_IN_USE');
    const sameEmail = await create(
      draftBody({ customerData: { ...draftBody().customerData, email: first.customerData.email.toUpperCase() } }),
    );
    assert.equal(sameEmail.status, 409);
    // An account that already exists (self-registered) holds its details against a draft as well.
    const existing = draftBody();
    await users().insertOne({
      principalType: 'CUSTOMER',
      fullName: 'Existing',
      email: existing.customerData.email,
      emailKey: existing.customerData.email,
      mobile: `+91${existing.customerData.mobile}`,
      mobileKey: existing.customerData.mobile,
      passwordHash: await hashPassword(MANAGER_PASSWORD),
      managementRole: null,
      accountStatus: 'ACTIVE',
      failedLoginCount: 0,
      lockedUntil: null,
      authVersion: 1,
      mfaRequired: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    assert.equal((await create(existing)).status, 409);
    assert.equal(
      await users().countDocuments({ mobileKey: existing.customerData.mobile }),
      1,
      'nothing was left behind by the refused draft',
    );
  });

  test('update: If-Match, stale version, own drafts only, one audit event, and the same data again changes nothing', async () => {
    const made = await create(draftBody());
    const id = made.json.data.id;
    const stored = await users().findOne({ _id: new ObjectId(id) });
    const next = draftBody({
      customerData: { fullName: 'Ravi Patel', mobile: stored.mobileKey, email: stored.email, businessName: 'Patel Poultry and Eggs' },
    });
    assert.equal((await patch(id, next)).status, 428);
    assert.equal((await patch(id, next, '"9"')).status, 412);
    const other = await patch(id, next, '"1"', 'MARKETING2');
    assert.equal(other.status, 403, 'a draft of someone else');
    assert.equal(other.json.code, 'SCOPE_DENIED');
    const ok = await patch(id, next, '"1"');
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    assert.equal(ok.json.data.customer.businessName, 'Patel Poultry and Eggs');
    assert.equal(ok.json.data.version, 2);
    assert.equal(ok.headers.get('etag'), '"2"');
    const events = await audit('onboarding.draft.update', id);
    assert.equal(events.length, 1);
    assert.equal(events[0].before.businessName, 'Patel Poultry');
    assert.equal(events[0].after.businessName, 'Patel Poultry and Eggs');
    const again = await patch(id, next, '"2"');
    assert.equal(again.status, 200);
    assert.equal(again.json.data.version, 2, 'nothing changed: no new version');
    assert.equal((await audit('onboarding.draft.update', id)).length, 1, 'and no second audit event');
    // Moving it to a PIN code that is not assigned is refused; a General Manager can change any draft.
    const away = await patch(id, { ...next, address: { ...next.address, pinCodeId: placeId(77) }, marketingPinCodeId: placeId(77) }, '"2"');
    assert.equal(away.status, 403, JSON.stringify(away.json));
    const byGm = await patch(id, { ...next, customerData: { ...next.customerData, fullName: 'Ravi K Patel' } }, '"2"', 'GENERAL_MANAGER');
    assert.equal(byGm.status, 200, JSON.stringify(byGm.json));
    assert.equal(byGm.json.data.customer.fullName, 'Ravi K Patel');
    // A mobile number that belongs to another account cannot be taken by an edit.
    const taken = draftBody();
    await create(taken);
    const steal = await patch(id, { ...next, customerData: { ...next.customerData, mobile: taken.customerData.mobile } }, '"3"');
    assert.equal(steal.status, 409, JSON.stringify(steal.json));
    assert.equal((await patch('not-an-id', next, '"1"')).status, 403, 'a missing draft looks like one outside the scope, for Marketing');
    assert.equal((await patch(placeId(99), next, '"1"', 'GENERAL_MANAGER')).status, 404);
  });

  test('a submitted record is no longer a draft: Marketing is stopped by the policy, General Manager and Super Admin by the service', async () => {
    const made = await create(draftBody());
    const id = made.json.data.id;
    const current = await users().findOne({ _id: new ObjectId(id) });
    const next = draftBody({
      customerData: { fullName: 'Ravi Patel', mobile: current.mobileKey, email: current.email, businessName: 'Changed After Submit' },
    });
    // Stand in for the customer's submission (the hand-off that does it is not built yet).
    await users().updateOne({ _id: current._id }, { $set: { accountStatus: 'PENDING_APPROVAL' } });
    await profiles().updateOne({ userId: current._id }, { $set: { 'approval.status': 'PENDING' } });
    const m = await patch(id, next, '"1"');
    assert.equal(m.status, 403, JSON.stringify(m.json));
    assert.equal(m.json.code, 'CONDITION_FAILED');
    for (const who of ['GENERAL_MANAGER', 'SUPER_ADMIN']) {
      const r = await patch(id, next, '"1"', who);
      assert.equal(r.status, 409, `${who}: ${JSON.stringify(r.json)}`);
      assert.equal(r.json.code, 'DRAFT_NOT_EDITABLE');
    }
    assert.equal((await profiles().findOne({ userId: current._id })).businessName, 'Patel Poultry', 'nothing was changed');
  });

  test('the list: Marketing sees only their own drafts, managers see all, and a submitted record is not a draft', async () => {
    const mine = (await create(draftBody())).json.data.id;
    const theirs = (await create(draftBody(), 'MARKETING2')).json.data.id;
    const byGm = (await create(draftBody(), 'GENERAL_MANAGER')).json.data.id;
    const ids = async (who, query = '') => {
      const r = await call('GET', `/admin/onboarding/drafts?limit=100${query}`, { token: staff[who].token });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      return r.json.items.map((x) => x.id);
    };
    const m = await ids('MARKETING');
    assert.ok(m.includes(mine));
    assert.equal(m.includes(theirs), false);
    assert.equal(m.includes(byGm), false);
    for (const who of ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER']) {
      const all = await ids(who);
      for (const id of [mine, theirs, byGm]) assert.ok(all.includes(id), `${who} sees ${id}`);
    }
    const one = await call('GET', '/admin/onboarding/drafts?limit=1', { token: staff.GENERAL_MANAGER.token });
    assert.equal(one.json.items.length, 1);
    assert.ok(one.json.nextCursor);
    const next = await call('GET', `/admin/onboarding/drafts?limit=1&cursor=${encodeURIComponent(one.json.nextCursor)}`, {
      token: staff.GENERAL_MANAGER.token,
    });
    assert.notEqual(next.json.items[0].id, one.json.items[0].id);
    assert.equal((await call('GET', '/admin/onboarding/drafts', { token: undefined })).status, 401);
    await users().updateOne({ _id: new ObjectId(mine) }, { $set: { accountStatus: 'PENDING_APPROVAL' } });
    await profiles().updateOne({ userId: new ObjectId(mine) }, { $set: { 'approval.status': 'PENDING' } });
    assert.equal((await ids('GENERAL_MANAGER')).includes(mine), false, 'once submitted it leaves the draft list');
  });

  test('whoever prepared a draft can never approve it: a General Manager draft is approved by someone else', async () => {
    const made = await create(draftBody(), 'GENERAL_MANAGER');
    const id = made.json.data.id;
    const u = await users().findOne({ _id: new ObjectId(id) });
    await users().updateOne({ _id: u._id }, { $set: { accountStatus: 'PENDING_APPROVAL' } });
    await profiles().updateOne({ userId: u._id }, { $set: { 'approval.status': 'PENDING' } });
    const body = { approvedCustomerTypes: ['TRADER'], expectedVersion: 1 };
    const self = await decide('GENERAL_MANAGER', id, 'approve', body);
    assert.equal(self.status, 403, JSON.stringify(self.json));
    assert.equal(self.json.code, 'SELF_APPROVAL');
    const other = await decide('SUPER_ADMIN', id, 'approve', body);
    assert.equal(other.status, 200, JSON.stringify(other.json));
    // A draft saved by Marketing is approved by the General Manager, as before.
    const viaMarketing = (await create(draftBody())).json.data.id;
    const mu = await users().findOne({ _id: new ObjectId(viaMarketing) });
    await users().updateOne({ _id: mu._id }, { $set: { accountStatus: 'PENDING_APPROVAL' } });
    await profiles().updateOne({ userId: mu._id }, { $set: { 'approval.status': 'PENDING' } });
    assert.equal((await decide('GENERAL_MANAGER', viaMarketing, 'approve', body)).status, 200);
  });
});
