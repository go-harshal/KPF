// Load test: many people using the real API at once (PRD 22 and 23.1; D-0272). Test data only, in a throwaway database that is
// dropped afterwards. It starts the API as its own process, seeds a catalogue, customers and past orders through the API, then runs
// customers and staff for a while and reports how long each kind of request took.
//   MONGODB_URI=mongodb://... node tools/loadtest/api-load.mjs [--users 100] [--staff 5] [--seconds 60] [--think-ms 2000] [--orders 500]
//     [--history 20000]  (copies of those orders written straight into the database, spread over the past year, so that the
//     dashboard and reports have a realistic amount to add up)
// Exits 1 if any request failed. Times depend on the machine: the targets are printed as met or not, they do not fail the run.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ObjectId, Long } from 'mongodb';
import { totp } from '@kpf/shared';
import { connect } from '../../apps/api/src/db/client.js';
import { INVENTORY_BALANCES, LOCATION_CODE } from '../../apps/api/src/db/inventory.js';
import { hashPassword } from '../../apps/api/src/security/passwords.js';

const arg = (name, dflt) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? Number(process.argv[i + 1]) : dflt;
};
const USERS = arg('users', 100);
const STAFF = arg('staff', 5);
const SECONDS = arg('seconds', 60);
const THINK = arg('think-ms', 2000);
const ORDERS = arg('orders', 500);
const PRODUCTS = arg('products', 40);
const HISTORY = arg('history', 20_000);
// PRD 22 (the recommended targets): 95 of 100 reads within 800 ms and writes within 1.5 s; dashboard within 3 s; reports within 5 s.
const TARGET = { read: 800, write: 1500, dashboard: 3000, report: 5000 };

const uri = process.env.MONGODB_URI;
if (!uri) {
  console.error('MONGODB_URI is not set; the load test needs a MongoDB replica set.');
  process.exit(2);
}
if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to run with NODE_ENV=production.');
  process.exit(2);
}

const dbName = `kpf_loadtest_${crypto.randomBytes(6).toString('hex')}`;
const work = mkdtempSync(path.join(os.tmpdir(), 'kpf-load-'));
const port = 3950;
const base = `http://127.0.0.1:${port}/api/v1`;
const password = `load ${crypto.randomBytes(12).toString('hex')} test`;
const rand = (n) => crypto.randomBytes(n).toString('hex');

const server = spawn(process.execPath, ['apps/api/src/server.js'], {
  env: {
    ...process.env,
    NODE_ENV: 'test',
    PORT: String(port),
    LOG_LEVEL: 'warn',
    MONGODB_URI: uri,
    MONGODB_DB: dbName,
    TRUST_PROXY_HOPS: '1',
    SESSION_HMAC_SECRET: rand(32),
    MFA_SECRET_ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64'),
    ASSET_STORAGE_DIR: path.join(work, 'assets'),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const serverLog = [];
for (const stream of [server.stdout, server.stderr])
  stream.on('data', (d) => {
    serverLog.push(String(d));
    if (serverLog.length > 200) serverLog.shift();
  });

const samples = new Map();
const failures = [];
let measuring = false;

let ipCounter = 0;
const nextIp = () => `10.9.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;
async function call(label, method, url, { body, token, ip, headers = {}, expect = [200, 201] } = {}) {
  const started = performance.now();
  let status = 0;
  let json;
  let etag = null;
  try {
    const res = await fetch(base + url, {
      method,
      headers: {
        'X-Forwarded-For': ip ?? nextIp(),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    status = res.status;
    etag = res.headers.get('etag');
    const text = await res.text();
    json = text ? JSON.parse(text) : null;
  } catch (e) {
    json = { error: e.message };
  }
  const ms = performance.now() - started;
  const ok = expect.includes(status);
  if (measuring && label) {
    if (!samples.has(label)) samples.set(label, { method, times: [], errors: 0 });
    const s = samples.get(label);
    s.times.push(ms);
    if (!ok) s.errors += 1;
  }
  if (!ok) failures.push(`${method} ${url} -> ${status} ${JSON.stringify(json).slice(0, 300)}`);
  return { ok, status, json, etag };
}
const must = async (...args) => {
  const r = await call(...args);
  if (!r.ok) throw new Error(failures.at(-1));
  return r;
};

async function waitForServer() {
  for (let i = 0; i < 100; i += 1) {
    try {
      if ((await fetch(`${base}/health`)).ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`the API did not start:\n${serverLog.join('')}`);
}

async function staffSignIn(db, passwordHash, role) {
  const email = `${role.toLowerCase()}-${rand(4)}@example.test`;
  const now = new Date();
  await db.collection('users').insertOne({
    principalType: 'MANAGEMENT',
    fullName: `Load ${role}`,
    email,
    emailKey: email,
    emailVerifiedAt: now,
    passwordHash,
    managementRole: role,
    accountStatus: 'ACTIVE',
    failedLoginCount: 0,
    lockedUntil: null,
    lastLoginAt: null,
    authVersion: 1,
    mfaRequired: true,
    createdAt: now,
    updatedAt: now,
  });
  const login = await must(null, 'POST', '/auth/admin/login', { body: { email, password, deviceName: 'load' } });
  const token = login.json.data.session.accessToken;
  const enrol = await must(null, 'POST', '/auth/admin/mfa/enrol', { token, body: { factor: 'TOTP' } });
  await must(null, 'POST', '/auth/admin/mfa/confirm', {
    token,
    body: { challengeId: enrol.json.data.challengeId, code: totp.totp(enrol.json.data.provisioning.secret, Date.now()) },
  });
  return token;
}

async function seed(ctx) {
  const { db } = ctx;
  const passwordHash = await hashPassword(password);
  const admin = await staffSignIn(db, passwordHash, 'SUPER_ADMIN');
  const bi = (en) => ({ en, hi: 'हिंदी' });
  const post = async (url, body, headers) => (await must(null, 'POST', url, { token: admin, body, headers })).json.data;
  const now = new Date();
  const pin = new ObjectId();
  await db.collection('geoNodes').insertOne({
    _id: pin,
    type: 'PIN_CODE',
    code: '888001',
    parentId: new ObjectId(),
    nameEn: 'PIN 888001',
    nameHi: 'पिन',
    active: true,
    sortOrder: 0,
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
  const unit = await post('/admin/catalogue/units', { code: 'LOADU', name: bi('Pieces'), precision: 0 });
  const categories = [];
  for (let c = 0; c < 4; c += 1) {
    const made = await must(null, 'POST', '/admin/catalogue/categories', {
      token: admin,
      body: { code: `LOAD-${c}`, name: bi(`Category ${c}`) },
    });
    await post(`/admin/catalogue/categories/${made.json.data.id}/publish`, { publishNow: true }, { 'If-Match': made.etag });
    categories.push(made.json.data.id);
  }
  const products = [];
  for (let p = 0; p < PRODUCTS; p += 1) {
    const made = await must(null, 'POST', '/admin/catalogue/products', {
      token: admin,
      body: {
        sku: `LOAD-${p}`,
        name: bi(`Product ${p}`),
        categoryId: categories[p % categories.length],
        unitId: unit.id,
        visibility: 'VISIBLE',
        taxCode: '0207',
        gstRateBps: 500,
        serviceability: { pinCodeIds: [String(pin)], customerTypes: ['TRADER'] },
      },
    });
    await post(`/admin/catalogue/products/${made.json.data.id}/publish`, { publishNow: true }, { 'If-Match': made.etag });
    const rule = await must(null, 'POST', '/admin/pricing/rules', {
      token: admin,
      body: {
        productId: made.json.data.id,
        customerType: 'TRADER',
        pinCodeId: String(pin),
        unitCode: 'LOADU',
        unitPricePaise: 500 + p,
        effectiveFrom: new Date(Date.now() + 86_400_000).toISOString(),
      },
    });
    await post(`/admin/pricing/rules/${rule.json.data.id}/publish`, { publishNow: true }, { 'If-Match': rule.etag });
    await db
      .collection('priceRules')
      .updateOne({ _id: new ObjectId(rule.json.data.id) }, { $set: { effectiveFrom: new Date(Date.now() - 86_400_000) } });
    await db.collection(INVENTORY_BALANCES).insertOne({
      locationCode: LOCATION_CODE,
      productId: new ObjectId(made.json.data.id),
      variantId: null,
      unitCode: 'LOADU',
      onHandMicro: Long.fromNumber(1_000_000_000_000),
      version: 1,
      updatedAt: now,
    });
    products.push(made.json.data.id);
  }

  const customers = [];
  for (let i = 0; i < USERS; i += 1) {
    const email = `load-cust-${i}@example.test`;
    const userId = new ObjectId();
    const addressId = new ObjectId();
    await db.collection('users').insertOne({
      _id: userId,
      principalType: 'CUSTOMER',
      fullName: `Load Customer ${i}`,
      email,
      emailKey: email,
      emailVerifiedAt: now,
      passwordHash,
      accountStatus: 'ACTIVE',
      failedLoginCount: 0,
      lockedUntil: null,
      lastLoginAt: null,
      authVersion: 1,
      createdAt: now,
      updatedAt: now,
    });
    await db.collection('customerProfiles').insertOne({
      userId,
      fullName: `Load Customer ${i}`,
      businessName: `Load Shop ${i}`,
      requestedCustomerTypes: ['TRADER'],
      customerTypes: ['TRADER'],
      source: 'SELF_REGISTRATION',
      pricingClassId: null,
      approval: { status: 'APPROVED', history: [] },
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
    await db.collection('customerAddresses').insertOne({
      _id: addressId,
      customerUserId: userId,
      label: 'Shop',
      contactName: 'Load',
      addressLine1: '1 Load Road',
      stateId: new ObjectId(),
      districtId: new ObjectId(),
      talukaId: new ObjectId(),
      villageCityId: new ObjectId(),
      pinCodeId: pin,
      pinCode: '888001',
      isDefault: true,
      isActive: true,
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
    const ip = nextIp();
    const login = await must(null, 'POST', '/auth/login', { ip, body: { identifier: email, password, deviceName: 'load' } });
    customers.push({ token: login.json.data.accessToken, ip, addressId: String(addressId), orders: [] });
  }
  return { admin, products, customers };
}

const pick = (list) => list[Math.floor(Math.random() * list.length)];

// Copies of real orders, spread over the past year. Each copy gets its own number and quote id (both unique in the database).
async function addHistory(db, count) {
  const orders = db.collection('orders');
  const templates = await orders.find({}).limit(200).toArray();
  if (!templates.length || count < 1) return;
  const prefix = templates[0].orderNumber.replace(/[0-9]+$/, '');
  const YEAR = 365 * 86_400_000;
  for (let done = 0; done < count; done += 1000) {
    const batch = Array.from({ length: Math.min(1000, count - done) }, (_, i) => {
      const t = { ...pick(templates) };
      delete t._id;
      const at = new Date(Date.now() - Math.random() * YEAR);
      return {
        ...t,
        orderNumber: `${prefix}${90_000_000 + done + i}`,
        quoteId: new ObjectId(),
        status: Math.random() < 0.05 ? 'CANCELLED' : t.status,
        createdAt: at,
        updatedAt: at,
      };
    });
    await orders.insertMany(batch);
  }
}
const basket = (who, products) => {
  const chosen = new Set();
  while (chosen.size < 1 + Math.floor(Math.random() * 3)) chosen.add(pick(products));
  return {
    addressId: who.addressId,
    selectedCustomerType: 'TRADER',
    lines: [...chosen].map((productId) => ({ productId, quantity: String(1 + Math.floor(Math.random() * 9)), unitCode: 'LOADU' })),
  };
};

async function placeOrder(who, products, label) {
  const body = basket(who, products);
  const quote = await call(label && 'order quote', 'POST', '/orders/quote', { token: who.token, ip: who.ip, body });
  if (!quote.ok) return;
  const placed = await call(label && 'place order', 'POST', '/orders', {
    token: who.token,
    ip: who.ip,
    body: { quoteId: quote.json.data.quoteId, quoteHash: quote.json.data.quoteHash, acceptedTermsVersion: 'load-test' },
    headers: { 'Idempotency-Key': `load-${rand(12)}` },
    expect: [201],
  });
  if (placed.ok) who.orders.push(placed.json.data.id);
}

// What a customer does, and how often: browsing mostly, buying now and then.
async function customerStep(who, { products }) {
  const roll = Math.random() * 100;
  const as = { token: who.token, ip: who.ip };
  if (roll < 3) return call('address lists', 'GET', '/geo/states', { ip: who.ip });
  if (roll < 10) return call('categories', 'GET', '/catalogue/categories', as);
  if (roll < 32) return call('product list', 'GET', `/catalogue/products?addressId=${who.addressId}&customerType=TRADER`, as);
  if (roll < 52) return call('product', 'GET', `/catalogue/products/${pick(products)}`, as);
  if (roll < 67)
    return call(
      'price',
      'GET',
      `/catalogue/products/${pick(products)}/price?addressId=${who.addressId}&customerType=TRADER&quantity=3&unitCode=LOADU`,
      as,
    );
  if (roll < 77) return call('save cart', 'PUT', '/cart', { ...as, body: basket(who, products) });
  if (roll < 83) return placeOrder(who, products, true);
  if (roll < 93) return call('my orders', 'GET', '/orders', as);
  if (roll < 97 && who.orders.length) return call('my order', 'GET', `/orders/${pick(who.orders)}`, as);
  return call('notifications', 'GET', '/notifications', as);
}

async function staffStep(_who, { admin, month, financialYear, orderIds }) {
  const roll = Math.random() * 100;
  const as = { token: admin };
  if (roll < 25) return call('staff dashboard', 'GET', '/admin/dashboard?range=MONTH', as);
  if (roll < 35) return call('staff trend', 'GET', '/admin/dashboard/trend?range=MONTH', as);
  if (roll < 45) return call('staff action queue', 'GET', '/admin/dashboard/action-queue', as);
  if (roll < 70) return call('staff order list', 'GET', '/admin/orders', as);
  if (roll < 80 && orderIds.length) return call('staff order', 'GET', `/admin/orders/${pick(orderIds)}`, as);
  if (roll < 87) return call('staff monthly report', 'GET', `/admin/reports/sales/monthly?year=${month.year}&month=${month.month}`, as);
  if (roll < 93) return call('staff yearly report', 'GET', `/admin/reports/sales/yearly?financialYear=${financialYear}`, as);
  return call('staff customers', 'GET', '/admin/customers', as);
}

async function person(step, who, data, until) {
  await new Promise((r) => setTimeout(r, Math.random() * THINK));
  while (performance.now() < until) {
    await step(who, data);
    await new Promise((r) => setTimeout(r, THINK * (0.5 + Math.random())));
  }
}

const percentile = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];

let ctx;
let exitCode = 1;
try {
  await waitForServer();
  ctx = await connect({ uri, dbName, appName: 'kpf-loadtest-api' });
  console.log(`seeding: ${PRODUCTS} products, ${USERS} customers, ${ORDERS} past orders`);
  const data = await seed(ctx);
  // past orders, so that the staff pages and reports have something to add up
  for (let done = 0; done < ORDERS; done += 20)
    await Promise.all(
      Array.from({ length: Math.min(20, ORDERS - done) }, (_, i) => placeOrder(data.customers[(done + i) % USERS], data.products)),
    );
  const orderIds = data.customers.flatMap((c) => c.orders);
  const today = new Date();
  const month = { year: today.getUTCFullYear(), month: today.getUTCMonth() + 1 };
  // India's financial year starts on 1 April.
  const startYear = month.month >= 4 ? month.year : month.year - 1;
  const financialYear = `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;
  if (failures.length) throw new Error(`seeding failed:\n${failures.slice(0, 5).join('\n')}`);
  await addHistory(ctx.db, HISTORY);
  console.log(`orders in the database: ${await ctx.db.collection('orders').countDocuments()}`);

  console.log(`running: ${USERS} customers and ${STAFF} staff for ${SECONDS} s, thinking about ${THINK} ms between requests`);
  measuring = true;
  const started = performance.now();
  const until = started + SECONDS * 1000;
  const shared = { ...data, month, financialYear, orderIds };
  await Promise.all([
    ...data.customers.map((c) => person(customerStep, c, shared, until)),
    ...Array.from({ length: STAFF }, () => person(staffStep, null, shared, until)),
  ]);
  const elapsed = (performance.now() - started) / 1000;
  measuring = false;

  let total = 0;
  const groups = { read: [], write: [], dashboard: [], report: [] };
  console.log('\nrequest                 count  errors    p50    p95    p99    max  (ms)');
  for (const [label, s] of [...samples].sort()) {
    s.times.sort((a, b) => a - b);
    total += s.times.length;
    groups[s.method === 'GET' || label === 'order quote' ? 'read' : 'write'].push(...s.times);
    if (label === 'staff dashboard' || label === 'staff trend' || label === 'staff action queue') groups.dashboard.push(...s.times);
    if (label.endsWith('report')) groups.report.push(...s.times);
    const n = (v) => String(Math.round(v)).padStart(6);
    console.log(
      `${label.padEnd(22)}${String(s.times.length).padStart(7)}${String(s.errors).padStart(8)}` +
        `${n(percentile(s.times, 50))}${n(percentile(s.times, 95))}${n(percentile(s.times, 99))}${n(s.times.at(-1))}`,
    );
  }
  console.log(`\n${total} requests in ${elapsed.toFixed(0)} s (${(total / elapsed).toFixed(1)} a second), ${failures.length} failed`);
  for (const [kind, times] of Object.entries(groups)) {
    if (!times.length) continue;
    times.sort((a, b) => a - b);
    const p95 = Math.round(percentile(times, 95));
    console.log(`${kind} p95 ${p95} ms, target ${TARGET[kind]} ms: ${p95 <= TARGET[kind] ? 'met' : 'NOT MET'}`);
  }
  console.log(`machine: ${os.cpus().length} cpu, ${Math.round(os.totalmem() / 1e9)} GB; API, database and load generator together`);
  if (failures.length) console.log(`first failures:\n${[...new Set(failures)].slice(0, 8).join('\n')}`);
  exitCode = failures.length ? 1 : 0;
} catch (e) {
  console.error(e.message);
  console.error(serverLog.join('').slice(-3000));
} finally {
  server.kill('SIGTERM');
  if (ctx) {
    if (dbName.startsWith('kpf_loadtest_')) await ctx.db.dropDatabase();
    await ctx.close();
  }
  rmSync(work, { recursive: true, force: true });
}
process.exit(exitCode);
