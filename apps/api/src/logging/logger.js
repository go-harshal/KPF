// The one logger. Same call shape the code already used, log(level, fields), so existing callers need no change; every line is one
// JSON object on one line, with the time, the level and the service name added by the logger and never overridable by the caller.
// Everything passes through redact() first. A failure while logging is swallowed: logging must not be able to break a request.
// What goes where: the application writes to standard error; keeping those lines for 180 days in India and keeping the clock
// right are host duties (docs/LOGGING_RETENTION_AND_CLOCK_PLAN.md), not something this file can provide.
import { redact, redactString } from './redact.js';

export const LEVELS = Object.freeze(['debug', 'info', 'warn', 'error']);
const MAX_LINE_BYTES = 8 * 1024;
const RESERVED = new Set(['time', 'level', 'service']);
const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{8,64}$/;

export function createLogger({ write = (line) => process.stderr.write(line), clock = () => new Date(), service = 'kpf' } = {}) {
  return function log(level, fields = {}) {
    try {
      const safeLevel = LEVELS.includes(level) ? level : 'info';
      const clean = redact(fields && typeof fields === 'object' ? fields : { message: String(fields) });
      const body = {};
      for (const [k, v] of Object.entries(
        typeof clean === 'object' && clean !== null && !Array.isArray(clean) ? clean : { value: clean },
      )) {
        if (!RESERVED.has(k)) body[k] = v;
      }
      // A request id was already limited to safe characters when it was accepted, so it is kept whole for correlation.
      if (typeof fields?.requestId === 'string' && SAFE_REQUEST_ID.test(fields.requestId)) body.requestId = fields.requestId;
      let line = JSON.stringify({ time: clock().toISOString(), level: safeLevel, service, ...body });
      if (Buffer.byteLength(line) > MAX_LINE_BYTES) {
        line = JSON.stringify({
          time: clock().toISOString(),
          level: safeLevel,
          service,
          truncated: true,
          message: redactString(String(body.message ?? '')).slice(0, 500),
          requestId: body.requestId,
        });
      }
      write(`${line}\n`);
    } catch {
      // Intentionally silent.
    }
  };
}

// A security-relevant event: same line format, tagged so a log shipper or a person can filter on category "security". The PRD says
// monitoring and alerting were not requested, so nothing here sends an alert; the tag is the whole "hook".
export function securityEvent(log, event, fields = {}) {
  log('warn', { ...fields, category: 'security', event });
}

// What to log about a caught error. Never the stack's first line (it repeats the message) and never the message of a database
// error: a duplicate-key message quotes the stored value, an email address for example.
export function describeError(err) {
  const name = typeof err?.name === 'string' ? err.name : 'Error';
  const code = err?.code;
  const database = name.startsWith('Mongo') || typeof code === 'number';
  const out = { errorName: name, errorCode: typeof code === 'string' || typeof code === 'number' ? code : undefined };
  if (!database && typeof err?.message === 'string') out.message = err.message;
  if (typeof err?.stack === 'string') {
    out.where = err.stack
      .split('\n')
      .slice(1, 6)
      .map((f) => f.trim().replace(/^at\s+/, ''));
  }
  return out;
}
