// Makes a throwaway approved customer with a delivery address in the CI stack and prints its access token, so that the attack scan can
// also send its requests as a customer. Run by dast.sh inside the API container. CI only: the database is thrown away afterwards.
import { randomBytes } from 'node:crypto';

const root = process.env.DAST_ROOT ?? '/app';
const { loadEnv } = await import(`${root}/apps/api/src/config/env.js`);
const { connect } = await import(`${root}/apps/api/src/db/client.js`);
const { hashPassword } = await import(`${root}/apps/api/src/security/passwords.js`);
const base = 'http://127.0.0.1:3000/api/v1';

const env = loadEnv(process.env);
// never on a real site: the throwaway CI stack is the only one that calls itself kpf.test
if (process.env.NODE_ENV === 'production' && new URL(process.env.PUBLIC_WEB_BASE_URL).hostname !== 'kpf.test')
  throw new Error('refusing to add a test customer here');
const { db, close } = await connect({ uri: env.mongodbUri, dbName: env.mongodbDb, appName: 'kpf-dast' });
const password = `Aa1-${randomBytes(24).toString('base64url')}`; // made here, used once, never printed
const email = `scan-customer-${randomBytes(4).toString('hex')}@kpf.test`;
const now = new Date();
const userId = (
  await db.collection('users').insertOne({
    principalType: 'CUSTOMER',
    fullName: 'Scan Customer',
    email,
    emailKey: email,
    emailVerifiedAt: now,
    passwordHash: await hashPassword(password),
    accountStatus: 'ACTIVE',
    failedLoginCount: 0,
    lockedUntil: null,
    lastLoginAt: null,
    authVersion: 1,
    createdAt: now,
    updatedAt: now,
  })
).insertedId;
await db.collection('customerProfiles').insertOne({
  userId,
  fullName: 'Scan Customer',
  businessName: 'Scan Traders',
  requestedCustomerTypes: ['TRADER'],
  customerTypes: ['TRADER'],
  source: 'SELF_REGISTRATION',
  pricingClassId: null,
  approval: { status: 'APPROVED', history: [] },
  version: 1,
  createdAt: now,
  updatedAt: now,
});
await close();

const res = await fetch(`${base}/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ identifier: email, password, deviceName: 'attack scan' }),
});
const json = await res.json();
if (!res.ok) throw new Error(`login: ${res.status} ${json.code}`);
process.stdout.write(json.data.accessToken);
