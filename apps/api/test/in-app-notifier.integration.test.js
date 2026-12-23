// The in-app notifier against a real MongoDB replica set (D-0204): the stored notice passes the collection's own validation,
// the unique dedupe index stops a repeat, and the customer's inbox read returns it. Skips locally when MONGODB_URI is unset.
import test, { describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Long, ObjectId } from 'mongodb';
import crypto from 'node:crypto';
import { connect } from '../src/db/client.js';
import { ensureCollections } from '../src/db/indexes.js';
import { createInAppNotifier } from '../src/notifications/in-app-notifier.js';
import { sendQueuedEmails, sendQueuedPushes, sweepCouponExpiry, sweepLowStock } from '../src/worker/jobs.js';
import { createCaptureTransport } from '../src/email/outbox.js';
import { createNotificationService } from '../src/services/notification-service.js';

const URI = process.env.MONGODB_URI;
if (process.env.KPF_REQUIRE_DB === '1' && !URI) {
  test('MongoDB integration tests must not be skipped in CI', () => assert.fail('KPF_REQUIRE_DB=1 but MONGODB_URI is not set'));
}

describe('in-app notifier on a real replica set', { skip: URI ? false : 'MONGODB_URI not set' }, () => {
  let ctx;
  let dbName;
  before(async () => {
    assert.notEqual(process.env.NODE_ENV, 'production', 'never run integration tests against production');
    dbName = `kpf_test_${crypto.randomBytes(6).toString('hex')}`;
    ctx = await connect({ uri: URI, dbName, appName: 'kpf-test-notifier' });
    await ensureCollections(ctx.db);
  });
  after(async () => {
    if (!ctx) return;
    if (dbName.startsWith('kpf_test_')) await ctx.db.dropDatabase();
    await ctx.close();
  });

  test('a stored notice is valid, appears in the inbox with its link, and a repeat is refused by the index', async () => {
    const db = ctx.db;
    const userId = new ObjectId();
    const orderId = new ObjectId();
    const at = new Date();
    await db.collection('users').insertOne({ _id: userId, fullName: 'Asha Sharma' }, { bypassDocumentValidation: true });
    await db
      .collection('orders')
      .insertOne(
        { _id: orderId, customerUserId: userId, orderNumber: 'KPF-2026-0001', status: 'CONFIRMED', totalPaise: 5000, version: 2 },
        { bypassDocumentValidation: true },
      );
    await db.collection('notificationConfig').insertOne(
      {
        _id: 'ROUTING',
        routes: [{ event: 'ORDER_STATUS_CHANGED', channels: ['IN_APP'], enabled: true }],
        version: 2,
        createdAt: at,
        updatedAt: at,
      },
      { bypassDocumentValidation: true },
    );
    const snap = (body, subject) => ({ subject, body, version: 2, publishedAt: at });
    await db.collection('notificationTemplates').insertMany(
      [
        {
          key: 'ORDER_STATUS_CHANGED',
          channel: 'IN_APP',
          language: 'en',
          body: 'x',
          status: 'PUBLISHED',
          publishedSnapshot: snap('Order {{orderNumber}} is {{status}}', 'Order update'),
          version: 2,
          createdAt: at,
          updatedAt: at,
        },
        {
          key: 'ORDER_STATUS_CHANGED',
          channel: 'IN_APP',
          language: 'hi',
          body: 'x',
          status: 'PUBLISHED',
          publishedSnapshot: snap('ऑर्डर {{orderNumber}}: {{status}}', 'ऑर्डर'),
          version: 2,
          createdAt: at,
          updatedAt: at,
        },
      ],
      { bypassDocumentValidation: true },
    );
    const notifier = createInAppNotifier({ db });
    assert.deepEqual(await notifier.order('ORDER_STATUS_CHANGED', String(orderId), { version: 2 }), { written: true });
    assert.equal((await notifier.order('ORDER_STATUS_CHANGED', String(orderId), { version: 2 })).reason, 'DUPLICATE');
    assert.equal(await db.collection('notifications').countDocuments({ customerUserId: userId }), 1);
    const inbox = await createNotificationService({ db }).list({ user: { _id: userId }, query: {} });
    const item = inbox.items[0];
    assert.equal(item.actionUrl, `app:/orders/${orderId}`);
    assert.equal(item.read, false);
    assert.equal(item.title.en, 'Order update');
    assert.match(item.body.en, /^Order KPF-2026-0001 is approved$/);
  });

  test('staff notices pass validation, reach only their owner, repeat safely, and the low-stock sweep alerts once per fall', async () => {
    const db = ctx.db;
    const at = new Date();
    const admin = new ObjectId();
    const other = new ObjectId();
    await db.collection('users').insertMany(
      [
        { _id: admin, principalType: 'MANAGEMENT', accountStatus: 'ACTIVE', managementRole: 'SUPER_ADMIN' },
        { _id: other, principalType: 'MANAGEMENT', accountStatus: 'ACTIVE', managementRole: 'ASSISTANT_MANAGER' },
      ],
      { bypassDocumentValidation: true },
    );
    await db.collection('notificationConfig').updateOne(
      { _id: 'ROUTING' },
      {
        $set: { routes: [{ event: 'LOW_STOCK_ALERT', channels: ['IN_APP'], enabled: true }], version: 3, updatedAt: at },
        $setOnInsert: { createdAt: at },
      },
      { upsert: true, bypassDocumentValidation: true },
    );
    const snap = (body) => ({ subject: null, body, version: 1, publishedAt: at });
    await db.collection('notificationTemplates').insertMany(
      ['en', 'hi'].map((language) => ({
        key: 'LOW_STOCK_ALERT',
        channel: 'IN_APP',
        language,
        body: 'x',
        status: 'PUBLISHED',
        publishedSnapshot: snap('{{productName}}: {{quantity}}'),
        version: 1,
        createdAt: at,
        updatedAt: at,
      })),
      { bypassDocumentValidation: true },
    );
    const productId = new ObjectId();
    await db.collection('products').insertOne({ _id: productId, name: { en: 'Eggs tray', hi: 'अंडे' } }, { bypassDocumentValidation: true });
    const balanceId = new ObjectId();
    await db.collection('inventoryBalances').insertOne(
      {
        _id: balanceId,
        locationCode: 'CENTRAL',
        productId,
        variantId: null,
        unitCode: 'PCS',
        onHandMicro: Long.fromNumber(4_000_000),
        version: 1,
        updatedAt: at,
      },
      { bypassDocumentValidation: true },
    );
    const notifier = createInAppNotifier({ db });
    assert.deepEqual(await sweepLowStock({ db, notifier, threshold: 10 }), { cleared: 0, alerted: 1 });
    assert.deepEqual(await sweepLowStock({ db, notifier, threshold: 10 }), { cleared: 0, alerted: 0 });
    assert.equal(await db.collection('notifications').countDocuments({ staffUserId: admin }), 1);
    assert.equal(await db.collection('notifications').countDocuments({ staffUserId: other }), 0);
    const service = createNotificationService({ db });
    const inbox = await service.list({ user: { _id: admin }, query: {}, staff: true });
    assert.equal(inbox.items.length, 1);
    assert.equal(inbox.items[0].actionUrl, '/portal/inventory');
    assert.equal((await service.list({ user: { _id: other }, query: {}, staff: true })).items.length, 0);
    await assert.rejects(() => service.markRead({ user: { _id: other }, id: inbox.items[0].id, staff: true }), { status: 404 });
    await service.markRead({ user: { _id: admin }, id: inbox.items[0].id, staff: true });
    assert.equal((await service.list({ user: { _id: admin }, query: { unreadOnly: 'true' }, staff: true })).items.length, 0);
  });

  test('account and coupon notices pass validation, show in the customer inbox with their link, and the coupon sweep alerts once', async () => {
    const db = ctx.db;
    const at = new Date();
    const userId = new ObjectId();
    await db.collection('users').insertOne({ _id: userId, fullName: 'Ravi Patel' }, { bypassDocumentValidation: true });
    const events = ['ACCOUNT_APPROVED', 'COUPON_ASSIGNED', 'COUPON_EXPIRING'];
    await db.collection('notificationConfig').updateOne(
      { _id: 'ROUTING' },
      {
        $set: { routes: events.map((event) => ({ event, channels: ['IN_APP'], enabled: true })), version: 4, updatedAt: at },
        $setOnInsert: { createdAt: at },
      },
      { upsert: true, bypassDocumentValidation: true },
    );
    await db.collection('notificationTemplates').insertMany(
      events.flatMap((key) =>
        ['en', 'hi'].map((language) => ({
          key,
          channel: 'IN_APP',
          language,
          body: 'x',
          status: 'PUBLISHED',
          publishedSnapshot: { subject: null, body: '{{customerName}} {{couponCode}} {{expiryDate}}', version: 1, publishedAt: at },
          version: 1,
          createdAt: at,
          updatedAt: at,
        })),
      ),
      { bypassDocumentValidation: true },
    );
    const couponId = new ObjectId();
    await db
      .collection('coupons')
      .insertOne(
        { _id: couponId, code: 'WELCOME10', name: 'Welcome', status: 'PUBLISHED', validUntil: new Date(at.getTime() + 24 * 3600 * 1000) },
        { bypassDocumentValidation: true },
      );
    await db
      .collection('couponAssignments')
      .insertOne(
        { _id: new ObjectId(), couponId, customerUserId: userId, status: 'ACTIVE', assignedAt: at },
        { bypassDocumentValidation: true },
      );
    const notifier = createInAppNotifier({ db });
    assert.equal((await notifier.account('ACCOUNT_APPROVED', String(userId), { version: 2 })).written, true);
    assert.equal((await notifier.couponAssigned(String(couponId), [String(userId)])).written, 1);
    assert.deepEqual(await sweepCouponExpiry({ db, notifier }), { notified: 1 });
    assert.deepEqual(await sweepCouponExpiry({ db, notifier }), { notified: 0 });
    const inbox = await createNotificationService({ db }).list({ user: { _id: userId }, query: {} });
    assert.equal(inbox.items.length, 3);
    const links = inbox.items.map((i) => i.actionUrl ?? 'none').sort();
    assert.deepEqual(links, ['app:/offers', 'app:/offers', 'none']);
  });

  test("P1-766 an event switched on for e-mail is queued once, in the customer's language and in both for staff, only with the provider on", async () => {
    const db = ctx.db;
    const at = new Date();
    const [customer, unverified, admin, orderId, otherOrder] = [0, 1, 2, 3, 4].map(() => new ObjectId());
    await db.collection('users').insertMany(
      [
        { _id: customer, fullName: 'Meena', email: 'meena@example.test', emailVerifiedAt: at, language: 'hi' },
        { _id: unverified, fullName: 'Om', email: 'om@example.test', emailVerifiedAt: null, language: 'en' },
        {
          _id: admin,
          principalType: 'MANAGEMENT',
          accountStatus: 'ACTIVE',
          managementRole: 'GENERAL_MANAGER',
          email: 'gm@example.test',
        },
      ],
      { bypassDocumentValidation: true },
    );
    const order = (_id, customerUserId) => ({
      _id,
      quoteId: new ObjectId(),
      customerUserId,
      orderNumber: _id.equals(orderId) ? 'KPF-9' : 'KPF-10',
      status: 'CONFIRMED',
      totalPaise: 12345,
      version: 1,
    });
    await db.collection('orders').insertMany([order(orderId, customer), order(otherOrder, unverified)], {
      bypassDocumentValidation: true,
    });
    const events = ['ORDER_APPROVED', 'CASH_REQUEST_PENDING'];
    await db.collection('notificationConfig').updateOne(
      { _id: 'ROUTING' },
      {
        $set: { routes: events.map((event) => ({ event, channels: ['EMAIL'], enabled: true })), version: 9, updatedAt: at },
        $setOnInsert: { createdAt: at },
      },
      { upsert: true, bypassDocumentValidation: true },
    );
    await db.collection('notificationTemplates').insertMany(
      events.flatMap((key) =>
        ['en', 'hi'].map((language) => ({
          key,
          channel: 'EMAIL',
          language,
          body: 'x',
          status: 'PUBLISHED',
          publishedSnapshot: { subject: `${language} {{orderNumber}}`, body: `${language} {{amount}}`, version: 1, publishedAt: at },
          version: 1,
          createdAt: at,
          updatedAt: at,
        })),
      ),
      { bypassDocumentValidation: true },
    );
    const notifier = createInAppNotifier({ db });
    const mails = () => db.collection('emailOutbox').find({ template: 'event_notice' }).sort({ to: 1 }).toArray();

    await notifier.order('ORDER_APPROVED', String(orderId));
    assert.equal((await mails()).length, 0, 'the e-mail provider is not on yet');
    await db
      .collection('notificationConfig')
      .insertOne({ _id: 'PROVIDER:EMAIL', channel: 'EMAIL', enabled: true }, { bypassDocumentValidation: true });

    await notifier.order('ORDER_APPROVED', String(orderId));
    await notifier.order('ORDER_APPROVED', String(orderId));
    await notifier.order('ORDER_APPROVED', String(otherOrder));
    await notifier.cashAwaitingDecision(String(orderId), { entry: 'c1:2' });
    const queued = await mails();
    assert.deepEqual(
      queued.map((m) => [m.to, m.locale]),
      [
        ['gm@example.test', 'en'],
        ['meena@example.test', 'hi'],
      ],
      'one each, none to the unverified address',
    );
    assert.deepEqual(queued[1].payload, { subject: 'hi KPF-9', body: 'hi ₹123.45' });
    assert.equal(queued[0].payload.subject, 'en KPF-9 / hi KPF-9');
    assert.equal(await db.collection('notifications').countDocuments({ customerUserId: customer }), 0, 'e-mail only');

    const sent = createCaptureTransport();
    await sendQueuedEmails({ db, transport: sent });
    const mail = sent.sent.find((m) => m.to === 'meena@example.test');
    assert.equal(mail.subject, 'Kunal Poultry Farms: hi KPF-9');
    assert.match(mail.text, /^hi ₹123\.45\n\nKunal Poultry Farms/);
  });

  test('P1-783 a push is queued once and sent to the phones still signed in; a removed app loses its token', async () => {
    const db = ctx.db;
    const at = new Date();
    const [customer, orderId, live, ended] = [0, 1, 2, 3].map(() => new ObjectId());
    await db
      .collection('users')
      .insertOne({ _id: customer, fullName: 'Lata', email: 'lata@example.test', language: 'en' }, { bypassDocumentValidation: true });
    await db
      .collection('orders')
      .insertOne(
        {
          _id: orderId,
          quoteId: new ObjectId(),
          customerUserId: customer,
          orderNumber: 'KPF-11',
          status: 'CONFIRMED',
          totalPaise: 100,
          version: 1,
        },
        { bypassDocumentValidation: true },
      );
    const later = new Date(at.getTime() + 3_600_000);
    await db.collection('authSessions').insertMany(
      [
        { _id: live, userId: customer, accessHash: 'p1', revokedAt: null, idleExpiresAt: later, absoluteExpiresAt: later },
        { _id: ended, userId: customer, accessHash: 'p2', revokedAt: at, idleExpiresAt: later, absoluteExpiresAt: later },
      ],
      { bypassDocumentValidation: true },
    );
    const phone = (sessionId, pushToken) => ({ customerUserId: customer, sessionId, pushToken, tokenHash: pushToken.padEnd(64, '0') });
    await db
      .collection('devices')
      .insertMany([phone(live, 'token-live-phone'), phone(live, 'token-removed-app'), phone(ended, 'token-signed-out')], {
        bypassDocumentValidation: true,
      });
    await db
      .collection('notificationConfig')
      .updateOne(
        { _id: 'ROUTING' },
        { $set: { routes: [{ event: 'ORDER_PLACED', channels: ['PUSH'], enabled: true }], version: 11, updatedAt: at } },
      );
    await db
      .collection('notificationConfig')
      .insertOne({ _id: 'PROVIDER:PUSH', channel: 'PUSH', enabled: true }, { bypassDocumentValidation: true });
    await db.collection('notificationTemplates').insertMany(
      ['en', 'hi'].map((language) => ({
        key: 'ORDER_PLACED',
        channel: 'PUSH',
        language,
        body: 'x',
        status: 'PUBLISHED',
        publishedSnapshot: { subject: null, body: `${language} {{orderNumber}}`, version: 1, publishedAt: at },
        version: 1,
        createdAt: at,
        updatedAt: at,
      })),
      { bypassDocumentValidation: true },
    );
    const notifier = createInAppNotifier({ db });
    await notifier.order('ORDER_PLACED', String(orderId));
    await notifier.order('ORDER_PLACED', String(orderId));
    assert.equal(await db.collection('pushOutbox').countDocuments({ userId: customer }), 1);

    const sent = [];
    const sender = {
      send: async (m) => (m.token === 'token-removed-app' ? 'GONE' : (sent.push(m), 'SENT')),
    };
    assert.deepEqual(await sendQueuedPushes({ db, sender }), { sent: 1, failed: 0 });
    assert.deepEqual(sent, [{ token: 'token-live-phone', title: 'en KPF-11', body: 'en KPF-11', link: `app:/orders/${orderId}` }]);
    assert.equal(await db.collection('devices').countDocuments({ pushToken: 'token-removed-app' }), 0);
    assert.equal((await db.collection('pushOutbox').findOne({ userId: customer })).status, 'SENT');
    assert.deepEqual(await sendQueuedPushes({ db, sender }), { sent: 0, failed: 0 });
  });
});
