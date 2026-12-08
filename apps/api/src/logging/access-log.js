// One line per request, written when the response has finished. Records who asked (an anonymous visitor, a customer or a management
// user, by id and role), what for (the contract operation, never the raw URL: a query string can carry a token), the status, the time
// taken, the client address and the request id. It never records a header, a cookie, a body or a query string.
// Refusals (401, 403, 423, 429) are tagged category "security" so they are easy to find; everything else is category "access".
import { securityEvent } from './logger.js';

const REFUSALS = new Set([401, 403, 423, 429]);

export function accessLog(log) {
  return (req, res, next) => {
    const started = process.hrtime.bigint();
    res.on('finish', () => {
      const actor = res.locals.actor;
      const fields = {
        requestId: req.id,
        method: req.method,
        operationId: res.locals.operationId ?? 'unmatched',
        status: res.statusCode,
        durationMs: Number((process.hrtime.bigint() - started) / 1000000n),
        ip: req.ip,
        actorKind: actor?.kind ?? 'anonymous',
        actorId: actor?.id,
        actorRole: actor?.role,
      };
      if (REFUSALS.has(res.statusCode)) securityEvent(log, 'access.refused', fields);
      else log(res.statusCode >= 500 ? 'error' : 'info', { ...fields, category: 'access' });
    });
    next();
  };
}
