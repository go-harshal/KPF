// Support tickets (D-0130) over real HTTP against a real MongoDB replica set.
// Locally these SKIP when MONGODB_URI is unset. In CI (KPF_REQUIRE_DB=1) a missing database fails instead of skipping.
import test, { describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import crypto from 'node:crypto';
import { once } from 'node:events';
import { totp } from '@kpf/shared';
import { loadEnv } from '../src/config/env.js';
import { connect } from '../src/db/client.js';
import { ensureCollections } from '../src/db/indexes.js';
import { buildApp } from '../src/compose.js';
import { createConformanceMiddleware } from '../src/http/response-conformance.js';
import { createLogger } from '../src/logging/logger.js';
import { createSettingsService } from '../src/services/settings-service.js';
import { createTicketService } from '../src/services/ticket-service.js';
import { escalateTickets } from '../src/worker/jobs.js';
import { hashPassword } from '../src/security/passwords.js';

const URI = process.env.MONGODB_URI;
if (process.env.KPF_REQUIRE_DB === '1' && !URI) {
  test('MongoDB integration tests must not be skipped in CI', () => assert.fail('KPF_REQUIRE_DB=1 but MONGODB_URI is not set'));
}

const MANAGER_PASSWORD = 'general manager pass 4455';

describe('support tickets on a real replica set', { skip: URI ? false : 'MONGODB_URI not set' }, () => {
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
    ctx = await connect({ uri: URI, dbName, appName: 'kpf-test-tickets' });
    await ensureCollections(ctx.db);
    env = loadEnv({ NODE_ENV: 'test', TRUST_PROXY_HOPS: '1' });
    const app = buildApp({ env, db: ctx.db, client: ctx.client, version: 'test', responseCheck: conformance.middleware, log });
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    base = `http://127.0.0.1:${server.address().port}/api/v1`;
    for (const role of ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING']) staff[role] = await signedInManager(role);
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

  const etag = (r) => r.headers.get('etag');
  const bi = (en, hi = 'हिंदी') => ({ en, hi });
  const hdr = (r) => ({ 'If-Match': etag(r) });
  const as = (role) => staff[role].token;
  const T = () => as('SUPER_ADMIN');
  const t0 = Date.now();
  const day = (n) => new Date(t0 + n * 86400000).toISOString();
  let pinA;
  let pinAcode;
  const geoPin = async (code) => {
    const id = new ObjectId();
    const now = new Date();
    await ctx.db.collection('geoNodes').insertOne({
      _id: id,
      type: 'PIN_CODE',
      code,
      parentId: new ObjectId(),
      nameEn: `PIN ${code}`,
      nameHi: 'पिन',
      active: true,
      sortOrder: 0,
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
    return id;
  };
  async function customer({ types, classId = null, pin = pinA, address = true }) {
    const email = `cust-${rand(4)}@example.test`;
    const now = new Date();
    const userId = new ObjectId();
    await users().insertOne({
      _id: userId,
      principalType: 'CUSTOMER',
      fullName: 'Cust',
      email,
      emailKey: email,
      emailVerifiedAt: now,
      passwordHash: await hashPassword(MANAGER_PASSWORD),
      accountStatus: 'ACTIVE',
      failedLoginCount: 0,
      lockedUntil: null,
      lastLoginAt: null,
      authVersion: 1,
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.collection('customerProfiles').insertOne({
      userId,
      fullName: 'Cust',
      businessName: 'Biz',
      requestedCustomerTypes: types,
      customerTypes: types,
      source: 'SELF_REGISTRATION',
      pricingClassId: classId ? new ObjectId(classId) : null,
      approval: { status: 'APPROVED', history: [] },
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
    let addressId = null;
    if (address) {
      addressId = new ObjectId();
      await ctx.db.collection('customerAddresses').insertOne({
        _id: addressId,
        customerUserId: userId,
        label: 'Shop',
        contactName: 'Cust',
        addressLine1: '1 Test Road',
        stateId: new ObjectId(),
        districtId: new ObjectId(),
        talukaId: new ObjectId(),
        villageCityId: new ObjectId(),
        pinCodeId: pin,
        pinCode: pin.equals(pinA) ? pinAcode : '777002',
        isDefault: true,
        isActive: true,
        version: 1,
        createdAt: now,
        updatedAt: now,
      });
    }
    const login = await call('POST', '/auth/login', { body: { identifier: email, password: MANAGER_PASSWORD, deviceName: 'phone' } });
    assert.equal(login.status, 200, JSON.stringify(login.json));
    return { token: login.json.data.accessToken, addressId: addressId ? String(addressId) : null, id: String(userId) };
  }
  const publish = async (made) => {
    const r = await call('POST', `/admin/catalogue/products/${made.json.data.id}/publish`, {
      token: T(),
      body: { publishNow: true },
      headers: hdr(made),
    });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    return r.json.data.id;
  };
  // Publishing needs a start that is not in the past, so a rule is made to start tomorrow and then moved back in the database
  // (a test-only step) so that it applies now. A rule given its own `effectiveFrom` keeps it.
  const newRule = async (over) => {
    const made = await call('POST', '/admin/pricing/rules', {
      token: T(),
      body: { customerType: 'TRADER', pinCodeId: String(pinA), unitCode: 'PCSX', effectiveFrom: day(1), ...over },
    });
    assert.equal(made.status, 200, JSON.stringify(made.json));
    const r = await call('POST', `/admin/pricing/rules/${made.json.data.id}/publish`, {
      token: T(),
      body: { publishNow: true },
      headers: hdr(made),
    });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    if (over.effectiveFrom === undefined)
      await ctx.db
        .collection('priceRules')
        .updateOne({ _id: new ObjectId(made.json.data.id) }, { $set: { effectiveFrom: new Date(day(-1)) } });
    return made.json.data.id;
  };
  let eggs;
  let chicken;
  let chickenVariant;

  before(async () => {
    await call('POST', '/admin/catalogue/units', { token: T(), body: { code: 'PCSO', name: bi('Pieces'), precision: 0 } });
    await call('POST', '/admin/catalogue/units', { token: T(), body: { code: 'KGO', name: bi('Kilogram'), precision: 3 } });
    const c = await call('POST', '/admin/catalogue/categories', { token: T(), body: { code: 'ORD-SHOWN', name: bi('Shown') } });
    const cat = c.json.data.id;
    await call('POST', `/admin/catalogue/categories/${cat}/publish`, { token: T(), body: { publishNow: true }, headers: hdr(c) });
    pinA = await geoPin('888001');
    pinAcode = '888001';
    const unitId = async (code) => (await ctx.db.collection('unitsOfMeasure').findOne({ code }))._id.toString();
    const mk = async (sku, unitCode, over = {}) =>
      publish(
        await call('POST', '/admin/catalogue/products', {
          token: T(),
          body: {
            sku,
            name: bi(sku),
            categoryId: cat,
            unitId: await unitId(unitCode),
            visibility: 'VISIBLE',
            taxCode: '0207',
            gstRateBps: 500,
            serviceability: { pinCodeIds: [String(pinA)], customerTypes: ['TRADER'] },
            ...over,
          },
        }),
      );
    eggs = await mk('ORD-EGGS', 'PCSO');
    chicken = await mk('ORD-CHICKEN', 'KGO', { variantDefinitions: [{ code: 'WHOLE', name: bi('Whole') }] });
    const prod = await ctx.db.collection('products').findOne({ _id: new ObjectId(chicken) });
    chickenVariant = String(prod.variants[0]._id);
    await newRule({ productId: eggs, unitCode: 'PCSO', unitPricePaise: 600 });
    await newRule({ productId: chicken, variantId: chickenVariant, unitCode: 'KGO', unitPricePaise: 25000 });
  });

  const idem = () => ({ 'Idempotency-Key': `idem-${rand(10)}` });
  const body = (over = {}) => ({
    title: 'Order did not arrive',
    description: 'My order has not been collected yet.',
    category: 'ORDER',
    priority: 'NORMAL',
    ...over,
  });
  const open = (who, over = {}, headers = idem()) => call('POST', '/tickets', { token: who.token, body: body(over), headers });
  const staffOpen = (role, over = {}, headers = idem()) => call('POST', '/admin/tickets', { token: as(role), body: body(over), headers });
  const act = (id, op, over, role) => call('POST', `/admin/tickets/${id}/${op}`, { token: as(role), body: over });
  const detail = (id, role = 'SUPER_ADMIN') => call('GET', `/admin/tickets/${id}`, { token: as(role) });
  const say = (who, id, message = 'Any news on this?') => call('POST', `/tickets/${id}/messages`, { token: who.token, body: { message } });
  const dbTicket = (id) => ctx.db.collection('tickets').findOne({ _id: new ObjectId(id) });

  test('a customer opens a ticket, which starts NEW, shows no internal fields, is safe to repeat, and is limited to 20 open', async () => {
    const who = await customer({ types: ['TRADER'] });
    const headers = idem();
    const a = await open(who, {}, headers);
    assert.equal(a.status, 201, JSON.stringify(a.json));
    const t = a.json.data;
    assert.equal(t.status, 'NEW');
    assert.equal(t.assignee, undefined);
    assert.equal(t.escalationLevel, undefined, 'level is internal');
    assert.equal((await open(who, {}, headers)).json.data.id, t.id, 'same key, same ticket');
    assert.equal(await ctx.db.collection('tickets').countDocuments({ customerUserId: new ObjectId(who.id) }), 1);
    assert.equal((await call('POST', '/tickets', { token: who.token, body: body() })).status, 400, 'key required');
    const stored = await dbTicket(t.id);
    assert.equal(stored.escalationLevel, 1);
    const mine = new ObjectId();
    await ctx.db
      .collection('orders')
      .insertOne(
        { _id: mine, orderNumber: `T-${rand(4)}`, quoteId: new ObjectId(), customerUserId: new ObjectId(who.id) },
        { bypassDocumentValidation: true },
      );
    assert.equal((await open(who, { orderId: String(mine) })).json.data.orderId, String(mine));
    const strays = [
      { customerId: who.id },
      { pinCodeId: String(pinA) },
      { attachmentAssetIds: [String(new ObjectId())] },
      { category: ' ' },
      { orderId: String(new ObjectId()) },
      { title: 'abc' },
      { priority: 'EXTREME' },
    ];
    for (const over of strays) assert.equal((await open(who, over)).status, 422, JSON.stringify(over));
    for (let i = 0; i < 18; i += 1) assert.equal((await open(who, { title: `Another question ${i}` })).status, 201);
    const over = await open(who, { title: 'One question too many' });
    assert.equal(over.status, 409);
    assert.equal(over.json.code, 'TOO_MANY_OPEN_TICKETS');
  });

  test('a customer sees only their own customer-made tickets; staff-made tickets are internal; management and signed-out callers are refused', async () => {
    const one = await customer({ types: ['TRADER'] });
    const two = await customer({ types: ['TRADER'] });
    const t = (await open(one)).json.data;
    assert.equal((await call('GET', `/tickets/${t.id}`, { token: two.token })).status, 404);
    assert.equal((await say(two, t.id)).status, 404);
    assert.deepEqual((await call('GET', '/tickets', { token: two.token })).json.items, []);
    const internal = (await staffOpen('ASSISTANT_MANAGER', { customerId: one.id })).json.data;
    assert.equal(
      (await call('GET', `/tickets/${internal.id}`, { token: one.token })).status,
      404,
      'internal ticket is not shown to the customer',
    );
    assert.equal((await say(one, internal.id)).status, 404);
    const list = await call('GET', '/tickets', { token: one.token });
    assert.deepEqual(
      list.json.items.map((x) => x.id),
      [t.id],
    );
    assert.equal((await call('GET', '/tickets?status=NONSENSE', { token: one.token })).status, 422);
    assert.equal((await call('GET', '/tickets/nope', { token: one.token })).status, 404);
    assert.equal((await call('GET', '/tickets', { token: T() })).status, 403);
    assert.equal((await call('GET', '/tickets')).status, 401);
    assert.equal((await call('POST', '/tickets', { token: T(), body: body(), headers: idem() })).status, 403);
  });

  test('the customer writes in the thread; empty text, attachments, a resolved ticket and a full thread are refused', async () => {
    const who = await customer({ types: ['TRADER'] });
    const t = (await open(who)).json.data;
    assert.equal((await say(who, t.id, 'Please check the order again.')).status, 200);
    assert.equal((await say(who, t.id, '   ')).status, 422);
    assert.equal(
      (
        await call('POST', `/tickets/${t.id}/messages`, {
          token: who.token,
          body: { message: 'hello', attachmentAssetIds: [String(new ObjectId())] },
        })
      ).status,
      422,
    );
    const thread = (await call('GET', `/tickets/${t.id}`, { token: who.token })).json.data;
    assert.deepEqual(
      thread.messages.map((m) => [m.authorType, m.body]),
      [['CUSTOMER', 'Please check the order again.']],
    );
    await ctx.db.collection('tickets').updateOne({ _id: new ObjectId(t.id) }, { $set: { messageCount: 500 } });
    const full = await say(who, t.id);
    assert.equal(full.status, 409);
    assert.equal(full.json.code, 'TICKET_THREAD_FULL');
  });

  test('staff create internal tickets; Marketing only for customers it onboarded; an order needs its customer; the PIN code must exist', async () => {
    const mine = await customer({ types: ['TRADER'] });
    const other = await customer({ types: ['TRADER'] });
    await ctx.db
      .collection('customerProfiles')
      .updateOne({ userId: new ObjectId(mine.id) }, { $set: { createdByMarketingUserId: new ObjectId(staff.MARKETING.id) } });
    for (const role of ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING']) {
      const r = await staffOpen(role, { customerId: mine.id });
      assert.equal(r.status, 201, `${role} ${JSON.stringify(r.json)}`);
      assert.equal(r.json.data.customerId, mine.id);
      assert.equal(r.json.data.escalationLevel, 1);
    }
    assert.equal((await staffOpen('MARKETING', { customerId: other.id })).status, 422, 'not its customer');
    assert.equal((await staffOpen('GENERAL_MANAGER', { customerId: other.id })).status, 201);
    assert.equal((await staffOpen('GENERAL_MANAGER', { customerId: String(new ObjectId()) })).status, 422);
    const o = new ObjectId();
    await ctx.db
      .collection('orders')
      .insertOne(
        { _id: o, orderNumber: `T-${rand(4)}`, quoteId: new ObjectId(), customerUserId: new ObjectId(other.id) },
        { bypassDocumentValidation: true },
      );
    assert.equal((await staffOpen('GENERAL_MANAGER', { orderId: String(o) })).status, 422, 'an order needs a customer id');
    assert.equal(
      (await staffOpen('GENERAL_MANAGER', { customerId: mine.id, orderId: String(o) })).status,
      422,
      "not that customer's order",
    );
    assert.equal((await staffOpen('GENERAL_MANAGER', { customerId: other.id, orderId: String(o) })).status, 201);
    assert.equal((await staffOpen('GENERAL_MANAGER', { pinCodeId: String(pinA) })).status, 201);
    assert.equal((await staffOpen('GENERAL_MANAGER', { pinCodeId: String(new ObjectId()) })).status, 422);
    assert.equal((await staffOpen('SUPER_ADMIN', { attachmentAssetIds: [String(new ObjectId())] })).status, 422);
    assert.equal((await call('POST', '/admin/tickets', { token: mine.token, body: body(), headers: idem() })).status, 403);
    const headers = idem();
    const a = await staffOpen('ASSISTANT_MANAGER', {}, headers);
    assert.equal((await staffOpen('ASSISTANT_MANAGER', {}, headers)).json.data.id, a.json.data.id, 'same key, same ticket');
  });

  test('staff reads: Super Admin, General Manager and Assistant Manager see all with the thread; Marketing sees only its own; filters and paging work', async () => {
    const who = await customer({ types: ['TRADER'] });
    const c = (await open(who, { title: 'Customer ticket', priority: 'HIGH' })).json.data;
    await say(who, c.id, 'First message');
    const m = (await staffOpen('MARKETING', { title: 'Marketing ticket' })).json.data;
    const a = (await staffOpen('ASSISTANT_MANAGER', { title: 'Assistant ticket', priority: 'URGENT' })).json.data;
    for (const role of ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER']) {
      const ids = (await call('GET', '/admin/tickets?limit=100', { token: as(role) })).json.items.map((x) => x.id);
      for (const id of [c.id, m.id, a.id]) assert.ok(ids.includes(id), `${role} sees ${id}`);
      const d = await detail(c.id, role);
      assert.equal(d.status, 200, role);
      assert.equal(d.json.data.ticket.customerId, who.id);
      assert.deepEqual(
        [d.json.data.ticket.customerName, d.json.data.ticket.customerBusinessName],
        ['Cust', 'Biz'],
        'staff detail carries the name',
      );
      const listed = (await call('GET', '/admin/tickets?limit=100', { token: as(role) })).json.items.find((x) => x.id === c.id);
      assert.deepEqual([listed.customerName, listed.customerBusinessName], ['Cust', 'Biz'], 'staff list carries the name');
      assert.deepEqual(
        d.json.data.messages.map((x) => x.body),
        ['First message'],
      );
    }
    const mk = (await call('GET', '/admin/tickets?limit=100', { token: as('MARKETING') })).json.items.map((x) => x.id);
    assert.deepEqual(
      mk.filter((id) => [c.id, m.id, a.id].includes(id)),
      [m.id],
      'Marketing sees only its own',
    );
    assert.equal((await detail(m.id, 'MARKETING')).status, 200);
    assert.equal((await detail(c.id, 'MARKETING')).status, 403);
    assert.equal((await call('GET', `/admin/tickets/${c.id}`, { token: who.token })).status, 403);
    const urgent = (await call('GET', '/admin/tickets?priority=URGENT&limit=100', { token: T() })).json.items.map((x) => x.id);
    assert.ok(urgent.includes(a.id) && !urgent.includes(c.id));
    assert.equal((await call('GET', '/admin/tickets?priority=SOON', { token: T() })).status, 422);
    assert.equal((await call('GET', '/admin/tickets?status=NONSENSE', { token: T() })).status, 422);
    const p1 = await call('GET', '/admin/tickets?limit=1', { token: T() });
    assert.ok(p1.json.nextCursor);
    const p2 = await call('GET', `/admin/tickets?limit=1&cursor=${p1.json.nextCursor}`, { token: T() });
    assert.notEqual(p2.json.items[0]?.id, p1.json.items[0].id);
  });

  test('assign: General Manager and Super Admin only; the assignee must be an active manager of a high enough role; the level can rise but not fall', async () => {
    const t = (await staffOpen('ASSISTANT_MANAGER')).json.data;
    for (const role of ['ASSISTANT_MANAGER', 'MARKETING'])
      assert.equal((await act(t.id, 'assign', { assigneeUserId: staff.ASSISTANT_MANAGER.id }, role)).status, 403, role);
    const cust = await customer({ types: ['TRADER'] });
    for (const bad of [cust.id, staff.MARKETING.id, String(new ObjectId()), 'nope'])
      assert.equal((await act(t.id, 'assign', { assigneeUserId: bad }, 'GENERAL_MANAGER')).status, 422, bad);
    const ok = await act(t.id, 'assign', { assigneeUserId: staff.ASSISTANT_MANAGER.id }, 'GENERAL_MANAGER');
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    assert.equal(ok.json.data.status, 'ASSIGNED');
    assert.equal(ok.json.data.assignee.id, staff.ASSISTANT_MANAGER.id);
    const tooLow = await act(t.id, 'assign', { assigneeUserId: staff.ASSISTANT_MANAGER.id, escalationLevel: 'L2' }, 'SUPER_ADMIN');
    assert.equal(tooLow.status, 422, 'an Assistant Manager cannot hold a level 2 ticket');
    const up = await act(
      t.id,
      'assign',
      { assigneeUserId: staff.GENERAL_MANAGER.id, escalationLevel: 'L2', reason: 'needs a manager' },
      'SUPER_ADMIN',
    );
    assert.equal(up.status, 200, JSON.stringify(up.json));
    assert.equal(up.json.data.escalationLevel, 2);
    const down = await act(t.id, 'assign', { assigneeUserId: staff.GENERAL_MANAGER.id, escalationLevel: 'L1' }, 'SUPER_ADMIN');
    assert.equal(down.json.code, 'LEVEL_CANNOT_GO_DOWN');
    assert.equal(
      (await act(t.id, 'assign', { assigneeUserId: staff.GENERAL_MANAGER.id, escalationLevel: 'L9' }, 'SUPER_ADMIN')).status,
      422,
    );
    const byAssignee = await call('GET', `/admin/tickets?assigneeUserId=${staff.GENERAL_MANAGER.id}&limit=100`, { token: T() });
    assert.ok(byAssignee.json.items.some((x) => x.id === t.id));
  });

  test('levels: an Assistant Manager can escalate a level 1 ticket but then cannot act on it; the level gates each role; escalation clears the assignee', async () => {
    const t = (await staffOpen('ASSISTANT_MANAGER')).json.data;
    await act(t.id, 'assign', { assigneeUserId: staff.ASSISTANT_MANAGER.id }, 'GENERAL_MANAGER');
    assert.equal((await act(t.id, 'escalate', { toLevel: 2, reason: 'x' }, 'ASSISTANT_MANAGER')).status, 422, 'reason too short');
    assert.equal(
      (await act(t.id, 'escalate', { toLevel: 1, reason: 'Not higher' }, 'ASSISTANT_MANAGER')).status,
      422,
      'the contract allows only levels 2 and 3',
    );
    const esc = await act(t.id, 'escalate', { toLevel: 2, reason: 'Customer is a large trader' }, 'ASSISTANT_MANAGER');
    assert.equal(esc.status, 200, JSON.stringify(esc.json));
    assert.equal(esc.json.data.status, 'ESCALATED');
    assert.equal(esc.json.data.escalationLevel, 2);
    assert.equal(esc.json.data.assignee, undefined, 'assignee cleared');
    for (const op of ['escalate', 'resolve', 'reopen'])
      assert.equal(
        (await act(t.id, op, { toLevel: 3, reason: 'again', resolution: 'done' }, 'ASSISTANT_MANAGER')).status,
        403,
        `AM ${op} at level 2`,
      );
    assert.equal((await act(t.id, 'escalate', { toLevel: 3, reason: 'Needs the owner' }, 'GENERAL_MANAGER')).status, 200);
    for (const op of ['escalate', 'resolve'])
      assert.equal(
        (await act(t.id, op, { toLevel: 3, reason: 'again', resolution: 'done' }, 'GENERAL_MANAGER')).status,
        403,
        `GM ${op} at level 3`,
      );
    assert.equal((await act(t.id, 'escalate', { toLevel: 3, reason: 'again' }, 'SUPER_ADMIN')).json.code, 'LEVEL_NOT_HIGHER');
    assert.equal((await act(t.id, 'escalate', { toLevel: 4, reason: 'again' }, 'SUPER_ADMIN')).status, 422);
    assert.equal((await act(t.id, 'resolve', { resolution: 'Handled by the owner.' }, 'SUPER_ADMIN')).status, 200);
    const reasons = (await ctx.db.collection('auditEvents').find({ targetId: t.id, action: 'TICKET_ESCALATED' }).toArray()).map(
      (e) => e.reason,
    );
    assert.deepEqual([...reasons].sort(), ['Customer is a large trader', 'Needs the owner']);
  });

  test('resolve adds the resolution to the customer thread, blocks further customer messages, and reopen brings the ticket back; every step is audited', async () => {
    const who = await customer({ types: ['TRADER'] });
    const t = (await open(who)).json.data;
    await say(who, t.id, 'Where is my order?');
    assert.equal((await act(t.id, 'reopen', { reason: 'not resolved yet' }, 'SUPER_ADMIN')).json.code, 'TICKET_NOT_RESOLVED');
    assert.equal((await act(t.id, 'resolve', { resolution: 'x' }, 'GENERAL_MANAGER')).status, 422);
    assert.equal((await act(t.id, 'resolve', { resolution: 'It was collected on Monday.' }, 'MARKETING')).status, 403);
    const done = await act(t.id, 'resolve', { resolution: 'It was collected on Monday.' }, 'GENERAL_MANAGER');
    assert.equal(done.status, 200, JSON.stringify(done.json));
    assert.equal(done.json.data.status, 'RESOLVED');
    assert.equal((await act(t.id, 'resolve', { resolution: 'Again, please.' }, 'GENERAL_MANAGER')).json.code, 'TICKET_RESOLVED');
    assert.equal((await act(t.id, 'assign', { assigneeUserId: staff.GENERAL_MANAGER.id }, 'GENERAL_MANAGER')).json.code, 'TICKET_RESOLVED');
    assert.equal((await act(t.id, 'escalate', { toLevel: 2, reason: 'too late' }, 'ASSISTANT_MANAGER')).json.code, 'TICKET_RESOLVED');
    const thread = (await call('GET', `/tickets/${t.id}`, { token: who.token })).json.data;
    assert.deepEqual(
      thread.messages.map((m) => [m.authorType, m.body]),
      [
        ['CUSTOMER', 'Where is my order?'],
        ['STAFF', 'It was collected on Monday.'],
      ],
    );
    assert.equal((await say(who, t.id)).json.code, 'TICKET_RESOLVED');
    const back = await act(t.id, 'reopen', { reason: 'Customer says it was not collected' }, 'ASSISTANT_MANAGER');
    assert.equal(back.status, 200, JSON.stringify(back.json));
    assert.equal(back.json.data.status, 'REOPENED');
    assert.equal((await say(who, t.id, 'It was not collected.')).status, 200, 'the customer can write again');
    const actions = (await ctx.db.collection('auditEvents').find({ targetId: t.id }).toArray()).map((e) => e.action).sort();
    assert.deepEqual(actions, ['TICKET_CREATED', 'TICKET_MESSAGE_ADDED', 'TICKET_MESSAGE_ADDED', 'TICKET_REOPENED', 'TICKET_RESOLVED']);
  });
  const reply = (id, role, message = 'We are looking into it.') =>
    call('POST', `/admin/tickets/${id}/messages`, { token: role ? as(role) : undefined, body: { message } });

  test('staff reply: the customer sees it as from staff; the status does not change; empty text, attachments, Marketing and anonymous are refused', async () => {
    const who = await customer({ types: ['TRADER'] });
    const t = (await open(who)).json.data;
    await say(who, t.id, 'Where is my order?');
    const r = await reply(t.id, 'ASSISTANT_MANAGER', 'We are checking with the farm.');
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.data.status, 'NEW');
    assert.equal((await dbTicket(t.id)).messageCount, 2);
    assert.equal((await reply(t.id, 'MARKETING')).status, 403);
    assert.equal((await reply(t.id, null)).status, 401);
    assert.equal((await reply(t.id, 'ASSISTANT_MANAGER', '   ')).status, 422);
    assert.equal(
      (
        await call('POST', `/admin/tickets/${t.id}/messages`, {
          token: as('SUPER_ADMIN'),
          body: { message: 'hi', attachmentAssetIds: [String(new ObjectId())] },
        })
      ).status,
      422,
    );
    for (const bad of ['nope', String(new ObjectId())]) assert.equal((await reply(bad, 'SUPER_ADMIN')).status, 404, bad);
    const thread = (await call('GET', `/tickets/${t.id}`, { token: who.token })).json.data;
    assert.deepEqual(
      thread.messages.map((m) => [m.authorType, m.body]),
      [
        ['CUSTOMER', 'Where is my order?'],
        ['STAFF', 'We are checking with the farm.'],
      ],
    );
    assert.equal(JSON.stringify(thread).includes(staff.ASSISTANT_MANAGER.id), false, 'the customer never sees who replied');
    const other = await customer({ types: ['TRADER'] });
    assert.equal((await call('GET', `/tickets/${t.id}`, { token: other.token })).status, 404);
  });

  test('staff reply follows the level rule, stops on a resolved ticket and a full thread, works on an internal ticket, and is audited without the text', async () => {
    const who = await customer({ types: ['TRADER'] });
    const t = (await open(who)).json.data;
    assert.equal((await act(t.id, 'escalate', { toLevel: 2, reason: 'Large trader' }, 'ASSISTANT_MANAGER')).status, 200);
    assert.equal((await reply(t.id, 'ASSISTANT_MANAGER')).status, 403, 'level 2 is above an Assistant Manager');
    assert.equal((await reply(t.id, 'GENERAL_MANAGER')).status, 200);
    await ctx.db.collection('tickets').updateOne({ _id: new ObjectId(t.id) }, { $set: { messageCount: 500 } });
    const full = await reply(t.id, 'SUPER_ADMIN');
    assert.equal(full.status, 409);
    assert.equal(full.json.code, 'TICKET_THREAD_FULL');
    await ctx.db.collection('tickets').updateOne({ _id: new ObjectId(t.id) }, { $set: { messageCount: 2 } });
    assert.equal((await act(t.id, 'resolve', { resolution: 'Sorted out for you.' }, 'SUPER_ADMIN')).status, 200);
    assert.equal((await reply(t.id, 'SUPER_ADMIN')).json.code, 'TICKET_RESOLVED');
    const events = await ctx.db.collection('auditEvents').find({ targetId: t.id, action: 'TICKET_STAFF_REPLIED' }).toArray();
    assert.equal(events.length, 1);
    assert.equal(JSON.stringify(events).includes('We are looking into it.'), false, 'the text is not in the audit event');
    const internal = (await staffOpen('ASSISTANT_MANAGER')).json.data;
    const note = await reply(internal.id, 'ASSISTANT_MANAGER', 'Call the supplier tomorrow.');
    assert.equal(note.status, 200, JSON.stringify(note.json));
    const read = await detail(internal.id);
    assert.deepEqual(
      read.json.data.messages.map((m) => [m.authorType, m.body]),
      [['STAFF', 'Call the supplier tomorrow.']],
    );
  });

  test('ticket targets: none until saved; then staff see due times and what is overdue, customers see neither (D-0267)', async () => {
    const who = await customer({ types: ['TRADER'] });
    const t = (await open(who)).json.data;
    assert.equal((await detail(t.id)).json.data.ticket.responseDueAt, undefined, 'no figures are built in');
    const none = { respondHours: null, resolveHours: null };
    const targets = { LOW: none, NORMAL: { respondHours: 2, resolveHours: 48 }, HIGH: none, URGENT: none };
    const save = (role, value) => call('PATCH', '/admin/settings/TICKET_TARGETS', { token: as(role), body: { value } });
    assert.equal((await save('GENERAL_MANAGER', { targets })).status, 404, 'Super Admin only');
    for (const bad of [{ targets: { NORMAL: none } }, { targets: { ...targets, LOW: { respondHours: 0, resolveHours: null } } }])
      assert.equal((await save('SUPER_ADMIN', bad)).status, 422);
    const saved = await save('SUPER_ADMIN', { targets });
    assert.equal(saved.status, 200, JSON.stringify(saved.json));

    // three hours old: the first reply is late, the resolution is not
    const createdAt = new Date(Date.now() - 3 * 3_600_000);
    await ctx.db.collection('tickets').updateOne({ _id: new ObjectId(t.id) }, { $set: { createdAt } });
    let k = (await detail(t.id)).json.data.ticket;
    assert.equal(k.responseDueAt, new Date(createdAt.getTime() + 2 * 3_600_000).toISOString());
    assert.deepEqual([k.responseOverdue, k.resolutionOverdue], [true, false]);
    const row = (await call('GET', '/admin/tickets?limit=100', { token: as('SUPER_ADMIN') })).json.items.find((x) => x.id === t.id);
    assert.equal(row.responseOverdue, true);
    const mine = await call('GET', `/tickets/${t.id}`, { token: who.token });
    assert.equal(mine.status, 200);
    assert.ok(!JSON.stringify(mine.json).includes('Overdue') && !JSON.stringify(mine.json).includes('DueAt'));

    assert.equal((await reply(t.id, 'SUPER_ADMIN')).status, 200);
    k = (await detail(t.id)).json.data.ticket;
    assert.equal(k.responseOverdue, undefined, 'answered');
    assert.equal(k.resolutionOverdue, false);
    assert.equal((await act(t.id, 'resolve', { resolution: 'Sorted out for you.' }, 'SUPER_ADMIN')).status, 200);
    assert.equal((await detail(t.id)).json.data.ticket.resolutionDueAt, undefined, 'resolved');
    assert.equal((await act(t.id, 'reopen', { reason: 'Still not right' }, 'SUPER_ADMIN')).status, 200);
    const again = (await dbTicket(t.id)).reopenedAt;
    assert.equal(
      (await detail(t.id)).json.data.ticket.resolutionDueAt,
      new Date(again.getTime() + 48 * 3_600_000).toISOString(),
      'after a reopening the resolution target runs afresh',
    );
  });

  test('P1-753 ticket stages: none until saved; staff set one on an open ticket; the customer sees only a stage meant for them (D-0328)', async () => {
    const who = await customer({ types: ['TRADER'] });
    const t = (await open(who)).json.data;
    const setStage = (stage, role = 'SUPER_ADMIN') => call('PUT', `/admin/tickets/${t.id}/stage`, { token: as(role), body: { stage } });
    const mine = async () => (await call('GET', `/tickets/${t.id}`, { token: who.token })).json.data;
    assert.deepEqual((await detail(t.id)).json.data.stageChoices, []);
    assert.equal((await setStage('In progress')).status, 422, 'none is built in');
    const stages = [
      { en: 'Waiting for your reply', hi: 'आपके जवाब का इंतज़ार', customerSees: true },
      { en: 'Waiting for the store', customerSees: false },
    ];
    const save = (role, value) => call('PATCH', '/admin/settings/TICKET_STAGES', { token: as(role), body: { value } });
    assert.equal((await save('GENERAL_MANAGER', { stages })).status, 404, 'Super Admin only');
    for (const bad of [
      { stages: [{ en: 'A' }] },
      { stages: [{ hi: 'क', customerSees: true }] },
      { stages: [{ en: 'x'.repeat(61), customerSees: true }] },
      { stages: [stages[0], { ...stages[0], customerSees: false }] },
      { stages: Array.from({ length: 13 }, (_, i) => ({ en: `Stage ${i}`, customerSees: true })) },
    ])
      assert.equal((await save('SUPER_ADMIN', bad)).status, 422, JSON.stringify(bad).slice(0, 60));
    assert.equal((await save('SUPER_ADMIN', { stages })).status, 200);
    assert.deepEqual((await detail(t.id)).json.data.stageChoices, stages);
    assert.equal((await setStage('Waiting for your reply', 'MARKETING')).status, 403);
    assert.equal((await setStage('Not a stage')).status, 422);

    const seen = await setStage('Waiting for your reply', 'ASSISTANT_MANAGER');
    assert.equal(seen.status, 200, JSON.stringify(seen.json));
    assert.deepEqual(seen.json.data.stage, stages[0]);
    assert.equal(seen.json.data.status, 'NEW', 'the status does not change');
    assert.deepEqual((await mine()).ticket.stage, { en: stages[0].en, hi: stages[0].hi });
    assert.equal((await mine()).stageChoices, undefined);

    assert.equal((await setStage('Waiting for the store')).status, 200);
    assert.equal((await mine()).ticket.stage, undefined, 'staff only');
    assert.equal((await detail(t.id)).json.data.ticket.stage.en, 'Waiting for the store');
    assert.equal((await setStage(null)).json.data.stage, undefined);
    assert.equal((await setStage('Waiting for your reply')).status, 200);

    assert.equal((await act(t.id, 'resolve', { resolution: 'Sorted out for you.' }, 'SUPER_ADMIN')).status, 200);
    assert.equal((await detail(t.id)).json.data.ticket.stage, undefined, 'resolving removes it');
    assert.deepEqual((await detail(t.id)).json.data.stageChoices, []);
    assert.equal((await setStage('Waiting for your reply')).json.code, 'TICKET_RESOLVED');
    assert.equal(await ctx.db.collection('auditEvents').countDocuments({ action: 'TICKET_STAGE_SET', targetId: t.id }), 4);
    await ctx.db.collection('settings').deleteOne({ key: 'TICKET_STAGES' });
  });

  // The worker's run as it would be `hours` from now.
  async function workerRun(hours) {
    const clock = () => new Date(Date.now() + hours * 3_600_000);
    const settings = createSettingsService({ db: ctx.db, clock });
    const tickets = createTicketService({ client: ctx.client, db: ctx.db, clock, policy: () => settings.ticketPolicy() });
    const told = [];
    const result = await escalateTickets({ tickets, notifier: { ticketEscalated: async (id) => told.push(id) } });
    assert.equal(result.escalated, told.length);
    return told;
  }
  const policyOf = (over = {}) => ({
    escalateAfterHours: {},
    reopen: { staffDays: null, customerDays: null },
    workingHours: null,
    ...over,
  });
  const savePolicy = (value, role = 'SUPER_ADMIN', headers = {}) =>
    call('PATCH', '/admin/settings/TICKET_POLICY', { token: as(role), body: { value }, headers });

  test('support policy: nothing moves by itself or reopens for customers until saved; values are checked; Super Admin only (PRD 18.3)', async () => {
    await ctx.db.collection('tickets').deleteMany({});
    const who = await customer({ types: ['TRADER'] });
    const t = (await open(who)).json.data;
    assert.deepEqual(await workerRun(10000), [], 'no policy, no automatic move');
    assert.equal((await detail(t.id)).json.data.ticket.escalatesAt, undefined);
    assert.equal((await act(t.id, 'resolve', { resolution: 'Sorted out for you.' }, 'SUPER_ADMIN')).status, 200);
    const refused = await call('POST', `/tickets/${t.id}/reopen`, { token: who.token, body: { reason: 'Still not right' } });
    assert.deepEqual([refused.status, refused.json.code], [409, 'REOPEN_NOT_AVAILABLE']);
    assert.equal((await savePolicy(policyOf(), 'GENERAL_MANAGER')).status, 404);
    for (const bad of [
      policyOf({ escalateAfterHours: { NORMAL: { L2: 0, L3: null } } }),
      policyOf({ escalateAfterHours: { SOON: { L2: 1, L3: null } } }),
      policyOf({ reopen: { staffDays: 400, customerDays: null } }),
      policyOf({ reopen: { staffDays: null, customerDays: 91 } }),
      policyOf({ workingHours: { days: [], from: '10:00', to: '18:00', skipClosedDays: false } }),
      policyOf({ workingHours: { days: ['MON'], from: '18:00', to: '10:00', skipClosedDays: false } }),
      { reopen: { staffDays: null, customerDays: null } },
    ])
      assert.equal((await savePolicy(bad)).status, 422, JSON.stringify(bad));
  });

  test('support policy: an unresolved ticket moves up after its hours, one level at a time, counted from the switch-on, and is audited', async () => {
    await ctx.db.collection('tickets').deleteMany({});
    await ctx.db.collection('settings').deleteOne({ key: 'TICKET_POLICY' });
    const who = await customer({ types: ['TRADER'] });
    const t = (await open(who)).json.data;
    const low = (await open(who, { priority: 'LOW' })).json.data;
    // an old ticket: it must not jump the moment the policy is switched on
    await ctx.db
      .collection('tickets')
      .updateOne({ _id: new ObjectId(t.id) }, { $set: { createdAt: new Date(Date.now() - 500 * 3_600_000) }, $unset: { levelSince: '' } });
    const on = policyOf({ escalateAfterHours: { NORMAL: { L2: 4, L3: 8 } } });
    const saved = await savePolicy(on);
    assert.equal(saved.status, 200, JSON.stringify(saved.json));
    const since = saved.json.data.value.escalationSince;
    assert.ok(since);
    const kept = await savePolicy(on, 'SUPER_ADMIN', { 'If-Match': saved.headers.get('etag') });
    assert.equal(kept.json.data.value.escalationSince, since, 'saving again does not restart the clocks');
    assert.equal((await detail(t.id)).json.data.ticket.escalatesAt, new Date(Date.parse(since) + 4 * 3_600_000).toISOString());
    assert.equal((await detail(low.id)).json.data.ticket.escalatesAt, undefined, 'no hours for this priority');
    assert.deepEqual(await workerRun(3), []);
    assert.equal((await act(t.id, 'assign', { assigneeUserId: staff.ASSISTANT_MANAGER.id }, 'SUPER_ADMIN')).status, 200);

    assert.deepEqual(await workerRun(5), [t.id]);
    let row = await dbTicket(t.id);
    assert.deepEqual([row.escalationLevel, row.status, row.assignee], [2, 'ESCALATED', null]);
    assert.deepEqual(await workerRun(5), [], 'level 2 has its own hours, counted from when it got there');
    assert.deepEqual(await workerRun(14), [t.id]);
    row = await dbTicket(t.id);
    assert.equal(row.escalationLevel, 3);
    assert.deepEqual(await workerRun(1000), [], 'nothing above level 3');
    assert.equal((await detail(t.id)).json.data.ticket.escalatesAt, undefined);
    assert.equal((await dbTicket(low.id)).escalationLevel, 1);

    const events = await ctx.db
      .collection('auditEvents')
      .find({ targetId: t.id, action: 'TICKET_ESCALATED' })
      .sort({ createdAt: 1 })
      .toArray();
    assert.deepEqual(
      events.map((e) => [e.actorRole, e.actorUserId, e.after.escalationLevel]),
      [
        ['SYSTEM', null, 2],
        ['SYSTEM', null, 3],
      ],
    );
    assert.match(events[0].reason, /within 4 hours at level L1/);
    const log = await call('GET', `/admin/audit-events?targetId=${t.id}`, { token: as('SUPER_ADMIN') });
    assert.equal(log.status, 200, JSON.stringify(log.json));
    const off = await savePolicy(policyOf(), 'SUPER_ADMIN', { 'If-Match': kept.headers.get('etag') });
    assert.equal(off.json.data.value.escalationSince, null);
    await ctx.db.collection('settings').deleteOne({ key: 'TICKET_POLICY' });
  });

  test('support policy: customers reopen only within the days allowed, with a reason that joins the thread; staff have their own limit', async () => {
    await ctx.db.collection('tickets').deleteMany({});
    await ctx.db.collection('settings').deleteOne({ key: 'TICKET_POLICY' });
    assert.equal((await savePolicy(policyOf({ reopen: { staffDays: 5, customerDays: 3 } }))).status, 200);
    const who = await customer({ types: ['TRADER'] });
    const t = (await open(who)).json.data;
    const reopen = (id, by = who, reason = 'The eggs are still missing') =>
      call('POST', `/tickets/${id}/reopen`, { token: by.token, body: { reason } });
    assert.equal((await reopen(t.id)).json.code, 'TICKET_NOT_RESOLVED');
    assert.equal((await act(t.id, 'resolve', { resolution: 'Sorted out for you.' }, 'SUPER_ADMIN')).status, 200);
    const mine = (await call('GET', `/tickets/${t.id}`, { token: who.token })).json.data.ticket;
    const resolvedAt = (await dbTicket(t.id)).resolvedAt;
    assert.equal(mine.reopenableUntil, new Date(resolvedAt.getTime() + 3 * 86_400_000).toISOString());
    const listed = (await call('GET', '/tickets', { token: who.token })).json.items.find((x) => x.id === t.id);
    assert.equal(listed.reopenableUntil, mine.reopenableUntil);
    assert.equal((await detail(t.id)).json.data.ticket.reopenableUntil, undefined, 'staff are not told this');
    assert.equal((await reopen(t.id, await customer({ types: ['TRADER'] }))).status, 404, 'somebody else’s ticket');
    assert.equal((await reopen(t.id, who, 'no')).status, 422);
    const back = await reopen(t.id);
    assert.equal(back.status, 200, JSON.stringify(back.json));
    assert.equal(back.json.data.status, 'REOPENED');
    const after = (await call('GET', `/tickets/${t.id}`, { token: who.token })).json.data;
    assert.equal(after.messages.at(-1).body, 'The eggs are still missing');
    assert.equal(after.ticket.reopenableUntil, undefined);

    assert.equal((await act(t.id, 'resolve', { resolution: 'Sorted out again.' }, 'SUPER_ADMIN')).status, 200);
    const age = (days) =>
      ctx.db
        .collection('tickets')
        .updateOne({ _id: new ObjectId(t.id) }, { $set: { resolvedAt: new Date(Date.now() - days * 86_400_000) } });
    await age(4);
    assert.equal((await reopen(t.id)).json.code, 'REOPEN_NOT_AVAILABLE');
    assert.equal((await call('GET', `/tickets/${t.id}`, { token: who.token })).json.data.ticket.reopenableUntil, undefined);
    await age(6);
    const late = await act(t.id, 'reopen', { reason: 'Customer called' }, 'SUPER_ADMIN');
    assert.deepEqual([late.status, late.json.code], [409, 'REOPEN_WINDOW_PASSED']);
    await age(4);
    assert.equal((await act(t.id, 'reopen', { reason: 'Customer called' }, 'SUPER_ADMIN')).status, 200);
    await ctx.db.collection('settings').deleteOne({ key: 'TICKET_POLICY' });
  });

  test('support policy: working hours and closed days move the due times', async () => {
    await ctx.db.collection('tickets').deleteMany({});
    const who = await customer({ types: ['TRADER'] });
    const t = (await open(who)).json.data;
    // Monday 2099-01-05 at 17:00 India time, the next day closed: two working hours end on Wednesday at 11:00
    await ctx.db.collection('tickets').updateOne({ _id: new ObjectId(t.id) }, { $set: { createdAt: new Date('2099-01-05T11:30:00Z') } });
    await ctx.db.collection('settings').deleteOne({ key: 'FARM_CLOSURES' });
    await ctx.db.collection('settings').deleteOne({ key: 'TICKET_TARGETS' });
    const none = { respondHours: null, resolveHours: null };
    await call('PATCH', '/admin/settings/TICKET_TARGETS', {
      token: T(),
      body: { value: { targets: { LOW: none, NORMAL: { respondHours: 2, resolveHours: null }, HIGH: none, URGENT: none } } },
    });
    await call('PATCH', '/admin/settings/FARM_CLOSURES', { token: T(), body: { value: { dates: ['2099-01-06'], note: {} } } });
    const workingHours = { days: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'], from: '10:00', to: '18:00', skipClosedDays: true };
    assert.equal((await savePolicy(policyOf({ workingHours }))).status, 200);
    assert.equal((await detail(t.id)).json.data.ticket.responseDueAt, '2099-01-07T05:30:00.000Z');
    for (const key of ['TICKET_POLICY', 'TICKET_TARGETS', 'FARM_CLOSURES']) await ctx.db.collection('settings').deleteOne({ key });
  });
});
