// Push messages through Firebase Cloud Messaging, HTTP v1 (D-0341). The service account file is read by the worker only; its key signs a
// short-lived token request and is never logged. The token address is fixed here, whatever the file says.
import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const fail = (code) => Object.assign(new Error(code), { code });

export async function readServiceAccount(path) {
  let account;
  try {
    account = JSON.parse(await readFile(path, 'utf8'));
  } catch {
    throw fail('FCM_SERVICE_ACCOUNT_UNREADABLE');
  }
  if (!account?.client_email || !account?.private_key) throw fail('FCM_SERVICE_ACCOUNT_NOT_VALID');
  return account;
}

export function createFcmSender({ projectId, serviceAccountFile, fetch = globalThis.fetch, clock = () => new Date() }) {
  let access = null; // { token, until }

  async function accessToken() {
    const now = Math.floor(clock().getTime() / 1000);
    if (access && access.until > now + 60) return access.token;
    const account = await readServiceAccount(serviceAccountFile);
    const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: account.client_email, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600 })}`;
    const signature = crypto.sign('RSA-SHA256', Buffer.from(unsigned), account.private_key).toString('base64url');
    const res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}` }),
      signal: AbortSignal.timeout(15000),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body?.access_token) throw fail('FCM_AUTH_REFUSED');
    access = { token: body.access_token, until: now + Number(body.expires_in ?? 3600) };
    return access.token;
  }

  return {
    /** Sends one message. 'SENT', or 'GONE' for a token that no longer belongs to an installed app. Throws on anything else. */
    async send({ token, title, body, link }) {
      const res = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`, {
        method: 'POST',
        headers: { authorization: `Bearer ${await accessToken()}`, 'content-type': 'application/json' },
        body: JSON.stringify({ message: { token, notification: { title, body }, ...(link ? { data: { link } } : {}) } }),
        signal: AbortSignal.timeout(15000),
      });
      if (res.ok) return 'SENT';
      const answer = await res.json().catch(() => null);
      if (res.status === 404 || answer?.error?.details?.some((d) => d.errorCode === 'UNREGISTERED')) return 'GONE';
      if (res.status === 401) access = null;
      throw fail(`FCM_${res.status}`);
    },
  };
}
