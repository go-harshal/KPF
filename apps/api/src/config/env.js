// Environment validation. Fail fast with a clear message. No secrets have defaults.
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { publicRoutes, sessionPolicy, uploadPolicy } from '@kpf/shared';
import { SMTP_TLS_MODES } from '../email/smtp-modes.js';
import { parseKey } from '../security/seal.js';

export function loadEnv(source = process.env) {
  const errors = [];
  const nodeEnv = source.NODE_ENV ?? 'development';
  if (!['development', 'test', 'staging', 'production'].includes(nodeEnv))
    errors.push('NODE_ENV must be development, test, staging or production');
  const portRaw = source.PORT ?? '3000';
  const port = Number(portRaw);
  if (!/^\d+$/.test(String(portRaw)) || port < 1 || port > 65535) errors.push('PORT must be an integer from 1 to 65535');
  const logLevel = source.LOG_LEVEL ?? 'info';
  if (!['debug', 'info', 'warn', 'error'].includes(logLevel)) errors.push('LOG_LEVEL must be debug, info, warn or error');
  if (nodeEnv === 'production' && /example|\.invalid/.test(source.API_PUBLIC_URL ?? ''))
    errors.push('API_PUBLIC_URL must be a real hostname in production');
  // Re-authentication window for step-up actions. Owner answer Q-13 (2026-12-08): default 24 hours. The upper bound of 24 hours
  // and the 60 second floor are safety limits chosen by the engineering side, not owner values (D-0060).
  const stepUpRaw = source.STEP_UP_MAX_AGE_SECONDS ?? '86400';
  const stepUpMaxAgeSeconds = Number(stepUpRaw);
  if (!/^\d+$/.test(String(stepUpRaw)) || stepUpMaxAgeSeconds < 60 || stepUpMaxAgeSeconds > 86400)
    errors.push('STEP_UP_MAX_AGE_SECONDS must be an integer from 60 to 86400');
  // Critical actions (D-0066: refunds, price publication, deletions, exports, settings, provider keys, ledger corrections, ...)
  // use a shorter window. Same 60..86400 bounds (owner confirmed 2026-12-08); the default of 900 s (15 minutes) is my security
  // judgement under the owner's delegation, and it may not exceed the standard window.
  // When it is not set, the default is 900 s or the standard window if that is shorter.
  const criticalRaw =
    source.STEP_UP_CRITICAL_MAX_AGE_SECONDS ?? String(Number.isInteger(stepUpMaxAgeSeconds) ? Math.min(900, stepUpMaxAgeSeconds) : 900);
  const stepUpCriticalMaxAgeSeconds = Number(criticalRaw);
  if (!/^\d+$/.test(String(criticalRaw)) || stepUpCriticalMaxAgeSeconds < 60 || stepUpCriticalMaxAgeSeconds > 86400)
    errors.push('STEP_UP_CRITICAL_MAX_AGE_SECONDS must be an integer from 60 to 86400');
  else if (/^\d+$/.test(String(stepUpRaw)) && stepUpCriticalMaxAgeSeconds > stepUpMaxAgeSeconds)
    errors.push('STEP_UP_CRITICAL_MAX_AGE_SECONDS must not exceed STEP_UP_MAX_AGE_SECONDS');
  // Lifetimes of the public account flows. Purge: owner answer 2026-12-08 17:08 IST is 30 days; the 1..365 bound is mine.
  // The two link lifetimes were proposed by me and accepted by the owner on 2026-12-08 17:46 IST (the PRD sets no duration; D-0080, D-0082).
  const lifetimes = {};
  for (const [key, spec] of Object.entries(publicRoutes.LIFETIME_SETTINGS)) {
    const raw = source[spec.env] ?? String(spec.default);
    const n = Number(raw);
    if (!/^\d+$/.test(String(raw)) || n < spec.min || n > spec.max)
      errors.push(`${spec.env} must be an integer from ${spec.min} to ${spec.max}`);
    lifetimes[key] = n;
  }
  const mongodbUri = source.MONGODB_URI ?? '';
  const mongodbDb = source.MONGODB_DB ?? 'kpf';
  if (!/^[A-Za-z0-9_-]{1,63}$/.test(mongodbDb)) errors.push('MONGODB_DB must be 1 to 63 letters, digits, underscore or hyphen');
  const protectedEnv = nodeEnv === 'production' || nodeEnv === 'staging';
  if (mongodbUri) {
    // Never echo the URI in an error: it can contain credentials.
    if (!/^mongodb(\+srv)?:\/\//.test(mongodbUri)) errors.push('MONGODB_URI must start with mongodb:// or mongodb+srv://');
    else if (protectedEnv) {
      const tls = mongodbUri.startsWith('mongodb+srv://') || /[?&](tls|ssl)=true(&|$)/i.test(mongodbUri);
      if (!tls) errors.push('MONGODB_URI must use TLS (mongodb+srv:// or tls=true) in staging and production');
      if (/\/\/([^/@]*@)?(localhost|127\.0\.0\.1|\[::1\])[:/?]/i.test(mongodbUri))
        errors.push('MONGODB_URI must not point at localhost in staging and production');
    }
  } else if (protectedEnv) errors.push('MONGODB_URI is required in staging and production');
  // Session, CSRF and MFA settings. Lifetimes: Blueprint 4.3 baseline approved by the owner on 2026-12-08 18:25 IST (D-0091).
  const sessions = sessionPolicy.loadSessionSettings(source, errors);
  // Secrets have no default in staging or production. In development and test an ephemeral random value is used, so a
  // restart signs everyone out and nothing is ever shared between environments.
  let sessionHmacSecret = source.SESSION_HMAC_SECRET ?? '';
  if (!sessionHmacSecret) {
    if (protectedEnv) errors.push('SESSION_HMAC_SECRET is required in staging and production');
    else sessionHmacSecret = crypto.randomBytes(32).toString('base64');
  } else if (sessionHmacSecret.length < 32) errors.push('SESSION_HMAC_SECRET must be at least 32 characters');
  let mfaEncryptionKey = null;
  const mfaKeyRaw = source.MFA_SECRET_ENCRYPTION_KEY || (protectedEnv ? '' : crypto.randomBytes(32).toString('base64'));
  try {
    mfaEncryptionKey = parseKey(mfaKeyRaw);
  } catch {
    errors.push('MFA_SECRET_ENCRYPTION_KEY must be 32 bytes, base64 encoded (required in staging and production)');
  }
  // Where one-time links point. The owner has not named a domain, so none is assumed: development uses localhost only.
  const webBaseRaw = source.PUBLIC_WEB_BASE_URL ?? (protectedEnv ? '' : 'http://localhost:3001');
  let publicWebBaseUrl = '';
  try {
    const u = new URL(webBaseRaw);
    if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password || u.search || u.hash || u.pathname !== '/')
      throw new Error('shape');
    if (protectedEnv && (u.protocol !== 'https:' || /example|\.invalid|localhost/.test(u.hostname)))
      errors.push('PUBLIC_WEB_BASE_URL must be a real https hostname in staging and production');
    publicWebBaseUrl = u.origin;
  } catch {
    errors.push('PUBLIC_WEB_BASE_URL must be an origin such as https://host (no path, query or credentials)');
  }
  // How many reverse proxies (the AWS load balancer) sit in front of the API. X-Forwarded-For is trusted for exactly this many hops;
  // a wrong value lets a caller fake its address and walk around the per-IP limits. 0 = trust none (the safe default).
  const hopsRaw = source.TRUST_PROXY_HOPS ?? '0';
  const trustProxyHops = Number(hopsRaw);
  if (!/^\d+$/.test(String(hopsRaw)) || trustProxyHops > 5) errors.push('TRUST_PROXY_HOPS must be an integer from 0 to 5');
  // Email. capture = keep messages in memory (development and test only). smtp = any provider or relay that speaks SMTP; the
  // host is not fixed (owner 2026-12-08 19:08 IST), so nothing here names a vendor. The password is read from the environment
  // (a secrets manager fills it in) and is never put in an error message.
  const emailTransport = source.EMAIL_TRANSPORT ?? 'capture';
  if (!['capture', 'smtp'].includes(emailTransport)) errors.push('EMAIL_TRANSPORT must be capture or smtp');
  if (protectedEnv && emailTransport !== 'smtp') errors.push('EMAIL_TRANSPORT must be smtp in staging and production');
  const emailFromAddress = source.EMAIL_FROM_ADDRESS ?? '';
  let smtp = null;
  if (emailTransport === 'smtp') {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailFromAddress))
      errors.push('EMAIL_FROM_ADDRESS must be an email address when EMAIL_TRANSPORT is smtp');
    const host = (source.SMTP_HOST ?? '').trim();
    if (!/^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/.test(host)) errors.push('SMTP_HOST must be a host name or address');
    else if (protectedEnv && /(^|\.)(localhost|example(\.[a-z]+)?|invalid)$/i.test(host))
      errors.push('SMTP_HOST must be a real host in staging and production');
    const tls = source.SMTP_TLS ?? 'starttls';
    if (!SMTP_TLS_MODES.includes(tls)) errors.push('SMTP_TLS must be implicit, starttls or none');
    else if (protectedEnv && tls === 'none') errors.push('SMTP_TLS must be implicit or starttls in staging and production');
    const portRaw = source.SMTP_PORT ?? (tls === 'implicit' ? '465' : '587');
    const smtpPort = Number(portRaw);
    if (!/^\d+$/.test(String(portRaw)) || smtpPort < 1 || smtpPort > 65535) errors.push('SMTP_PORT must be an integer from 1 to 65535');
    const user = source.SMTP_USER ?? '';
    const password = source.SMTP_PASSWORD ?? '';
    if (Boolean(user) !== Boolean(password)) errors.push('SMTP_USER and SMTP_PASSWORD must be set together or both left empty');
    smtp = { host, port: smtpPort, tls, user, password };
  }
  // Razorpay (D-0117). No account exists yet, so every value is optional: with none set, payments answer 503 PAYMENTS_NOT_CONFIGURED and
  // nothing else changes. Key id and secret go together; the webhook secret is separate. Secrets are never echoed in an error.
  const razorpayKeyId = (source.RAZORPAY_KEY_ID ?? '').trim();
  const razorpayKeySecret = source.RAZORPAY_KEY_SECRET ?? '';
  const razorpayWebhookSecret = source.RAZORPAY_WEBHOOK_SECRET ?? '';
  if (Boolean(razorpayKeyId) !== Boolean(razorpayKeySecret))
    errors.push('RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET must be set together or both left empty');
  if (razorpayKeyId && !/^[A-Za-z0-9_]{6,60}$/.test(razorpayKeyId)) errors.push('RAZORPAY_KEY_ID is not a valid key id');
  if (razorpayWebhookSecret && razorpayWebhookSecret.length < 8) errors.push('RAZORPAY_WEBHOOK_SECRET must be at least 8 characters');
  const razorpay = Object.freeze({
    keyId: razorpayKeyId || null,
    keySecret: razorpayKeySecret || null,
    webhookSecret: razorpayWebhookSecret || null,
  });
  // Push messages (D-0341): a Firebase project and its service account key file. Both or neither; with neither, nothing is pushed.
  const fcmProjectId = (source.FCM_PROJECT_ID ?? '').trim();
  const fcmFile = (source.FCM_SERVICE_ACCOUNT_FILE ?? '').trim();
  if (Boolean(fcmProjectId) !== Boolean(fcmFile))
    errors.push('FCM_PROJECT_ID and FCM_SERVICE_ACCOUNT_FILE must be set together or both left empty');
  if (fcmProjectId && !/^[a-z0-9-]{4,40}$/.test(fcmProjectId)) errors.push('FCM_PROJECT_ID is not a valid project id');
  const fcm = fcmProjectId && fcmFile ? Object.freeze({ projectId: fcmProjectId, serviceAccountFile: fcmFile }) : null;
  // Grievance clock (D-0127). The Blueprint (section on the E-Commerce Rules 2026 amendment, in force from 1 January 2027) states an
  // acknowledgement within 48 hours and redress within one month, and says counsel confirms the values. They are therefore settings, not
  // constants: hours to acknowledge and days to resolve. Until the settings module exists they are read from the environment.
  const grievanceAckHours = Number(source.GRIEVANCE_ACK_HOURS ?? '48');
  const grievanceResolveDays = Number(source.GRIEVANCE_RESOLVE_DAYS ?? '30');
  if (!Number.isInteger(grievanceAckHours) || grievanceAckHours < 1 || grievanceAckHours > 720)
    errors.push('GRIEVANCE_ACK_HOURS must be a whole number from 1 to 720');
  if (!Number.isInteger(grievanceResolveDays) || grievanceResolveDays < 1 || grievanceResolveDays > 365)
    errors.push('GRIEVANCE_RESOLVE_DAYS must be a whole number from 1 to 365');
  const grievance = Object.freeze({ ackHours: grievanceAckHours, resolveDays: grievanceResolveDays });
  // Privacy-request clock (D-0128). No period is stated in the approved documents and none is assumed: with the setting empty a request
  // has no due date. Counsel supplies the period; the value is whole days from receipt.
  const privacyDueRaw = (source.PRIVACY_REQUEST_DUE_DAYS ?? '').trim();
  const privacyRequestDueDays = privacyDueRaw === '' ? null : Number(privacyDueRaw);
  if (
    privacyRequestDueDays !== null &&
    (!Number.isInteger(privacyRequestDueDays) || privacyRequestDueDays < 1 || privacyRequestDueDays > 365)
  )
    errors.push('PRIVACY_REQUEST_DUE_DAYS must be empty or a whole number from 1 to 365');
  // Uploads (D-0102). Where private files live, how long an upload address works, the size cap per purpose, and the malware scanner.
  // The size caps, the lifetime and the choice of scanner are my proposals; the owner has approved none of them yet.
  let apiOrigin = '';
  if (source.API_PUBLIC_URL) {
    try {
      const u = new URL(source.API_PUBLIC_URL);
      if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password || u.search || u.hash || u.pathname !== '/')
        throw new Error('shape');
      if (protectedEnv && u.protocol !== 'https:') errors.push('API_PUBLIC_URL must use https in staging and production');
      apiOrigin = u.origin;
    } catch {
      errors.push('API_PUBLIC_URL must be an origin such as https://host (no path, query or credentials)');
    }
  } else if (protectedEnv) errors.push('API_PUBLIC_URL is required in staging and production (upload addresses are built from it)');
  const storageDirRaw = source.ASSET_STORAGE_DIR ?? '';
  let assetStorageDir = storageDirRaw;
  if (!storageDirRaw) {
    if (protectedEnv) errors.push('ASSET_STORAGE_DIR is required in staging and production');
    else assetStorageDir = path.join(os.tmpdir(), 'kpf-assets-dev');
  } else if (!path.isAbsolute(storageDirRaw)) errors.push('ASSET_STORAGE_DIR must be an absolute path');
  const { caps: uploadCaps, errors: capErrors } = uploadPolicy.loadUploadCaps(source);
  errors.push(...capErrors);
  const ttlSpec = uploadPolicy.UPLOAD_URL_TTL_SETTING;
  const ttlRaw = source[ttlSpec.env] ?? String(ttlSpec.default);
  const uploadUrlTtlSeconds = Number(ttlRaw);
  if (!/^\d+$/.test(String(ttlRaw)) || uploadUrlTtlSeconds < ttlSpec.min || uploadUrlTtlSeconds > ttlSpec.max)
    errors.push(`${ttlSpec.env} must be an integer from ${ttlSpec.min} to ${ttlSpec.max}`);
  // The scanner must be named on purpose in staging and production, so running without one is a decision and never a default.
  const scannerRaw = source.UPLOAD_SCANNER ?? (protectedEnv ? '' : 'none');
  if (!['none', 'clamd'].includes(scannerRaw))
    errors.push('UPLOAD_SCANNER must be none or clamd (it must be set in staging and production)');
  const clamdHost = (source.CLAMD_HOST ?? '127.0.0.1').trim();
  const clamdPortRaw = source.CLAMD_PORT ?? '3310';
  const clamdPort = Number(clamdPortRaw);
  if (scannerRaw === 'clamd') {
    if (!/^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/.test(clamdHost)) errors.push('CLAMD_HOST must be a host name or address');
    if (!/^\d+$/.test(String(clamdPortRaw)) || clamdPort < 1 || clamdPort > 65535)
      errors.push('CLAMD_PORT must be an integer from 1 to 65535');
  }
  // Refuse passwords found in public breach lists (D-0288). `hibp` calls api.pwnedpasswords.com with 5 characters of a hash.
  const passwordBreachCheck = source.PASSWORD_BREACH_CHECK ?? 'none';
  if (!['none', 'hibp'].includes(passwordBreachCheck)) errors.push('PASSWORD_BREACH_CHECK must be none or hibp');
  if (errors.length) throw new Error('Invalid environment:\n- ' + errors.join('\n- '));
  return Object.freeze({
    nodeEnv,
    port,
    logLevel,
    apiPublicUrl: apiOrigin,
    mongodbUri,
    mongodbDb,
    stepUpMaxAgeSeconds,
    stepUpCriticalMaxAgeSeconds,
    ...lifetimes,
    sessions,
    sessionHmacSecret,
    mfaEncryptionKey,
    mfaIssuer: 'Kunal Poultry Farms',
    publicWebBaseUrl,
    emailTransport,
    emailFromAddress,
    smtp,
    razorpay,
    fcm,
    passwordBreachCheck,
    grievance,
    privacyRequestDueDays,
    trustProxyHops,
    assetStorageDir,
    uploadCaps,
    uploadUrlTtlSeconds,
    uploadScanner: { mode: scannerRaw, host: clamdHost, port: clamdPort },
  });
}
