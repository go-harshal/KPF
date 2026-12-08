// Environment validation. Fail fast with a clear message. No secrets have defaults.
import { publicRoutes } from '@kpf/shared';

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
  if (errors.length) throw new Error('Invalid environment:\n- ' + errors.join('\n- '));
  return Object.freeze({
    nodeEnv,
    port,
    logLevel,
    apiPublicUrl: source.API_PUBLIC_URL ?? '',
    mongodbUri,
    mongodbDb,
    stepUpMaxAgeSeconds,
    stepUpCriticalMaxAgeSeconds,
    ...lifetimes,
  });
}
