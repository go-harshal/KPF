// Signs in a throwaway Super Admin in the CI stack and prints the access token, so that the attack scan can reach the signed-in
// operations. Run by dast.sh inside the API container, from a one-time setup token. CI only: the database is thrown away afterwards.
import { randomBytes, randomUUID } from 'node:crypto';

const root = process.env.DAST_ROOT ?? '/app';
const { totp } = await import(`${root}/packages/shared/src/security/totp.js`);
const base = 'http://127.0.0.1:3000/api/v1';

async function post(path, body, token) {
  const res = await fetch(base + path, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'idempotency-key': randomUUID(),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`${path}: ${res.status} ${json.code}`);
  return json.data;
}

const session = await post('/auth/admin/bootstrap/claim', {
  email: process.env.DAST_EMAIL,
  setupToken: process.env.DAST_SETUP_TOKEN,
  newPassword: `Aa1-${randomBytes(24).toString('base64url')}`, // made here, used once, never printed
  deviceName: 'attack scan',
});
const token = session.accessToken;
const enrolment = await post('/auth/admin/mfa/enrol', {}, token);
const code = totp(enrolment.provisioning.secret, Date.now());
await post('/auth/admin/mfa/confirm', { challengeId: enrolment.challengeId, code }, token);
process.stdout.write(token);
