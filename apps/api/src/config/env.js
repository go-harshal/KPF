// Environment validation. Fail fast with a clear message. No secrets have defaults.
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
  return Object.freeze({ nodeEnv, port, logLevel, apiPublicUrl: source.API_PUBLIC_URL ?? '', mongodbUri, mongodbDb });
}
