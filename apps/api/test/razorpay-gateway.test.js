// Razorpay signature check and gateway behaviour with no network (D-0117).
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createRazorpayGateway, verifyWebhookSignature } from '../src/services/razorpay-gateway.js';
import { loadEnv } from '../src/config/env.js';

const SECRET = 'whsec_unit_test_only';
const sig = (raw, secret = SECRET) => crypto.createHmac('sha256', secret).update(raw).digest('hex');

test('a signature is valid only over the exact bytes, with the right secret, in hex', () => {
  const raw = Buffer.from('{"event":"payment.captured"}');
  assert.equal(verifyWebhookSignature(raw, sig(raw), SECRET), true);
  assert.equal(verifyWebhookSignature(raw, sig(raw).toUpperCase(), SECRET), true);
  assert.equal(verifyWebhookSignature(Buffer.from('{"event":"payment.captured"} '), sig(raw), SECRET), false);
  assert.equal(verifyWebhookSignature(raw, sig(raw, 'other-secret-value'), SECRET), false);
  assert.equal(verifyWebhookSignature(raw, sig(raw), ''), false);
  assert.equal(verifyWebhookSignature(raw, undefined, SECRET), false);
  assert.equal(verifyWebhookSignature(raw, 'abc', SECRET), false);
  assert.equal(verifyWebhookSignature(raw.toString(), sig(raw), SECRET), false, 'a string is not the raw bytes');
  assert.equal(verifyWebhookSignature(undefined, sig(raw), SECRET), false);
});

test('the gateway sends basic auth, exact paise and maps the provider answer; failures become 502 without detail', async () => {
  const seen = [];
  const ok = createRazorpayGateway({
    keyId: 'rzp_test_unit01',
    keySecret: 'unit-secret',
    fetchImpl: async (url, init) => {
      seen.push({ url, init });
      return {
        ok: true,
        json: async () =>
          init.method === 'POST' ? { id: 'order_1' } : { id: 'pay_1', order_id: 'order_1', status: 'captured', amount: 500, fee: 12 },
      };
    },
  });
  assert.deepEqual(await ok.createOrder({ amountPaise: 68500, receipt: 'KPF-ORD-00000001', notes: {} }), { id: 'order_1' });
  assert.equal(JSON.parse(seen[0].init.body).amount, 68500);
  assert.equal(JSON.parse(seen[0].init.body).currency, 'INR');
  assert.match(seen[0].init.headers.Authorization, /^Basic /);
  assert.deepEqual(await ok.fetchPayment('pay_1'), { id: 'pay_1', orderId: 'order_1', status: 'captured', amountPaise: 500, feePaise: 12 });
  const down = createRazorpayGateway({
    keyId: 'k',
    keySecret: 's',
    fetchImpl: async () => {
      throw new Error('secret-detail');
    },
  });
  await assert.rejects(down.fetchPayment('pay_1'), (e) => e.status === 502 && !JSON.stringify(e).includes('secret-detail'));
  const bad = createRazorpayGateway({
    keyId: 'k',
    keySecret: 's',
    fetchImpl: async () => ({ ok: false, json: async () => ({ error: 'x' }) }),
  });
  await assert.rejects(bad.createOrder({ amountPaise: 100, receipt: 'r' }), (e) => e.status === 502 && e.code === 'PAYMENT_GATEWAY_ERROR');
});

test('Razorpay settings are optional, but a partial key pair is an error that never prints a value', () => {
  assert.equal(loadEnv({ NODE_ENV: 'test' }).razorpay.keyId, null);
  const full = loadEnv({
    NODE_ENV: 'test',
    RAZORPAY_KEY_ID: 'rzp_test_abc123',
    RAZORPAY_KEY_SECRET: 'secretsecret',
    RAZORPAY_WEBHOOK_SECRET: 'whsec_12345678',
  });
  assert.equal(full.razorpay.webhookSecret, 'whsec_12345678');
  assert.throws(
    () => loadEnv({ NODE_ENV: 'test', RAZORPAY_KEY_ID: 'rzp_test_abc123' }),
    (e) => /together/.test(e.message) && !e.message.includes('rzp_test_abc123'),
  );
  assert.throws(() => loadEnv({ NODE_ENV: 'test', RAZORPAY_WEBHOOK_SECRET: 'short' }), /at least 8/);
});

test('order attempts and refunds: the paths, the idempotency header, and which failures mean nothing happened', async () => {
  const seen = [];
  let answer = { ok: true, status: 200, body: { items: [{ id: 'pay_1', order_id: 'order_1', status: 'captured', amount: 500 }] } };
  const gw = createRazorpayGateway({
    keyId: 'rzp_test_x',
    keySecret: 'y',
    fetchImpl: async (url, init) => {
      seen.push({ url, init });
      return { ok: answer.ok, status: answer.status, json: async () => answer.body };
    },
  });
  assert.equal((await gw.fetchOrderPayments('order_1'))[0].amountPaise, 500);
  assert.match(seen[0].url, /\/orders\/order_1\/payments$/);
  answer = {
    ok: true,
    status: 200,
    body: { id: 'rfnd_1', payment_id: 'pay_1', status: 'pending', amount: 100, notes: { kpfRefundId: 'abc' } },
  };
  const made = await gw.createRefund({ paymentId: 'pay_1', amountPaise: 100, ourId: 'abcdef123456' });
  assert.deepEqual([made.id, made.status, made.ourId], ['rfnd_1', 'pending', 'abc']);
  assert.match(seen[1].url, /\/payments\/pay_1\/refund$/);
  assert.equal(seen[1].init.headers['X-Refund-Idempotency'], 'kpf-refund-abcdef123456');
  assert.deepEqual(JSON.parse(seen[1].init.body), { amount: 100, notes: { kpfRefundId: 'abcdef123456' } });
  answer = { ok: true, status: 200, body: { items: [] } };
  assert.deepEqual(await gw.fetchRefunds('pay_1'), []);
  for (const [status, refused] of [
    [400, true],
    [401, true],
    [409, false],
    [429, false],
    [500, false],
  ]) {
    answer = { ok: false, status, body: {} };
    await assert.rejects(gw.createRefund({ paymentId: 'pay_1', amountPaise: 100, ourId: 'abcdef123456' }), (e) => e.refused === refused);
  }
});
