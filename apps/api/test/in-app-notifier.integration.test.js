// The in-app notifier against a real MongoDB replica set (D-0204): the stored notice passes the collection's own validation,
// the unique dedupe index stops a repeat, and the customer's inbox read returns it. Skips locally when MONGODB_URI is unset.
import test, { describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import crypto from 'node:crypto';
import { connect } from '../src/db/client.js';
import { ensureCollections } from '../src/db/indexes.js';
import { createInAppNotifier } from '../src/notifications/in-app-notifier.js';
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
});
