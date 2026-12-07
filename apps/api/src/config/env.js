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
  if (errors.length) throw new Error('Invalid environment:\n- ' + errors.join('\n- '));
  return Object.freeze({ nodeEnv, port, logLevel, apiPublicUrl: source.API_PUBLIC_URL ?? '' });
}
