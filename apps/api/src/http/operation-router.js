// One route per contract operation, each behind the same gate (SEC-030). Order inside the gate:
//   1. who is calling (bearer token or admin cookie), and CSRF for cookie writes;
//   2. record loading (only if the handler needs a record to judge object scope, and only for a caller of a kind that may call it);
//   3. the authorisation engine: deny by default, an unknown operation is denied;
//   4. body checks against the contract schema (415 wrong content type, 422 invalid), then the attempt limit;
//   5. the handler. An operation with no handler yet answers 501 AFTER authorisation, never before.
// A handler is { rateLimit?(req, { ip, principal }), load?(req, principal), purpose?(req), sensitive?(req), handle(ctx) } and returns { status, data, headers }.
import { requestContext } from '../db/request-context.js';
import express from 'express';
import { authz, ApiError } from '@kpf/shared';
import { describeErrors } from './validators.js';

const BODY_METHODS = new Set(['POST', 'PUT', 'PATCH']);
export const toExpressPath = (p) => p.replace(/\{([^}]+)\}/g, ':$1');

// Static segments before parameter segments, so "/admin/users/export" is never taken for "/admin/users/:id".
function compareRoutes([, a], [, b]) {
  const x = a.p.split('/');
  const y = b.p.split('/');
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if (x[i] === undefined) return -1;
    if (y[i] === undefined) return 1;
    const px = x[i].startsWith('{');
    const py = y[i].startsWith('{');
    if (px !== py) return px ? 1 : -1;
  }
  return a.p.localeCompare(b.p);
}

export function denialError(decision) {
  const notFound = decision.code === 'OBJECT_NOT_OWNED';
  const unauth = decision.status === 401;
  return new ApiError(
    notFound ? 404 : decision.status,
    notFound ? 'NOT_FOUND' : unauth ? 'UNAUTHENTICATED' : decision.code,
    notFound ? 'Not found' : unauth ? 'Authentication required' : 'Not permitted',
    unauth || notFound ? undefined : decision.reason,
    decision.stepUpRequired ? { meta: { stepUpTier: decision.stepUpTier } } : {},
  );
}

export function buildOperationRouter({
  operations = authz.OPERATIONS,
  handlers = {},
  authorizer,
  resolvePrincipal,
  validators,
  limiter,
  clientIp = (req) => req.ip,
  // (principal, operation, payload) -> the payload this person may see. Applied to every successful JSON answer of the handler.
  redact = async (_principal, _op, payload) => payload,
}) {
  if (!authorizer || !resolvePrincipal) throw new Error('buildOperationRouter needs an authorizer and a principal resolver');
  const router = express.Router();
  const entries = Object.entries(operations).sort(compareRoutes);
  // A handler that asks for a rate limit needs a limiter policy for its operation. Without one the first request would fail with a 500,
  // so refuse to start instead. (A limiter without has() cannot be checked; the test limiters are like that.)
  if (limiter && typeof limiter.has === 'function') {
    const gaps = entries.map(([id]) => id).filter((id) => handlers[id]?.rateLimit && !limiter.has(id));
    if (gaps.length) throw new Error(`rate limit requested without a limiter policy for: ${gaps.join(', ')}`);
  }
  for (const [operationId, op] of entries) {
    const handler = handlers[operationId];
    const gate = async (req, res) => {
      res.locals.operationId = operationId;
      const resolved = await resolvePrincipal(req);
      // For the access log only: who asked, as an id and a role. Never a token, never any other part of the principal.
      res.locals.actor = { kind: resolved.principal?.kind, id: resolved.principal?.id, role: resolved.principal?.role };
      if (resolved.csrfOk === false) throw new ApiError(403, 'CSRF_FAILED', 'Request refused', 'The CSRF token is missing or not valid.');
      const principal = resolved.principal;
      const ctx = {};
      if (handler?.purpose) ctx.purpose = handler.purpose(req);
      // A handler that knows this particular call is a sensitive change asks for the critical re-authentication window (D-0218).
      if (handler?.sensitive) ctx.sensitive = handler.sensitive(req) === true;
      // Someone who could never call this operation is turned away before any record is looked up: "not found" against "sign in
      // first" would tell a stranger which records exist.
      const couldCall = op.kind === 'public' || (op.principals ?? ['management']).includes(principal?.kind);
      if (handler?.load && couldCall) {
        const loaded = await handler.load(req, principal);
        if (loaded?.resource) ctx.resource = loaded.resource;
        if (loaded?.scopeRecord) ctx.scopeRecord = loaded.scopeRecord;
      }
      const decision = authorizer.authorize(principal, operationId, ctx);
      if (!decision.allow) {
        // An allowed-in-principle call whose record cannot be loaded because no handler exists yet is "not implemented", not "denied".
        if (decision.code === 'RESOURCE_REQUIRED' && !handler)
          throw new ApiError(501, 'NOT_IMPLEMENTED', 'Not implemented', 'This operation is not available yet.');
        throw denialError(decision);
      }
      if (!handler) throw new ApiError(501, 'NOT_IMPLEMENTED', 'Not implemented', 'This operation is not available yet.');

      const rule = validators?.get(operationId);
      if (rule?.hasBody && BODY_METHODS.has(op.m)) {
        // The contract lists the media types a body may have: application/json for nearly every operation, the file types for an upload.
        if (!rule.mediaTypes.length || !req.is(rule.mediaTypes))
          throw new ApiError(
            415,
            'UNSUPPORTED_MEDIA_TYPE',
            'Unsupported media type',
            rule.mediaTypes.length === 1 ? `Send ${rule.mediaTypes[0]}.` : `Send one of: ${rule.mediaTypes.join(', ')}.`,
          );
        if (rule.validate && !rule.validate(req.body ?? {})) {
          const e = new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request body does not match the contract.', {
            meta: { errors: describeErrors(rule.validate.errors) },
          });
          throw e;
        }
      }
      if (limiter && handler.rateLimit) {
        const subjects = handler.rateLimit(req, { ip: clientIp(req), principal });
        const r = await limiter.check(operationId, subjects);
        if (!r.allowed)
          throw new ApiError(429, 'RATE_LIMITED', 'Too many requests', 'Try again later.', {
            headers: { 'Retry-After': String(r.retryAfterSeconds) },
          });
      }
      const out = await handler.handle({
        req,
        res,
        principal,
        session: resolved.session,
        user: resolved.user,
        decision,
        resource: ctx.resource,
        ip: clientIp(req),
      });
      if (res.headersSent) return;
      const status = out?.status ?? 200;
      if (out?.headers) res.set(out.headers);
      if (status === 204) return res.status(204).end();
      // A list answers with the contract's page envelope (items, nextCursor, requestId) instead of { data }.
      if (out?.page) {
        const items = await redact(principal, op, out.page.items);
        return res.status(status).json({ items, nextCursor: out.page.nextCursor ?? null, requestId: req.id });
      }
      return res.status(status).json({ data: await redact(principal, op, out?.data), requestId: req.id });
    };
    const inContext = (req, res) => requestContext.run({ userAgent: req.get('user-agent') }, () => gate(req, res));
    inContext.operationId = operationId;
    router[op.m.toLowerCase()](toExpressPath(op.p), inContext);
  }
  router.operationCount = entries.length;
  return router;
}
