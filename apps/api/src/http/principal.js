// Turns the request's credentials into the principal the authorisation engine understands. Bearer token first, then the admin
// cookie. A cookie is only accepted for a browser (ADMIN_WEB) session and its mutating requests must carry the CSRF token.
import { readBearer, readCookie, csrfTokenFor, constantTimeEqual } from '../security/tokens.js';

export const ADMIN_COOKIE = '__Host-kpf_admin';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function createPrincipalResolver({ auth, config, handoff = null }) {
  return async function resolvePrincipal(req) {
    const bearer = readBearer(req.headers.authorization);
    const cookie = bearer ? null : readCookie(req.headers.cookie, ADMIN_COOKIE);
    const token = bearer ?? cookie;
    if (!token) return { principal: { kind: 'anonymous' }, via: null };
    const found = await auth.resolveAccess(token);
    // A hand-off session token (D-0107) is a bearer token too, but for ONE draft and only the customer-side hand-off operations.
    if (!found && bearer && handoff) {
      const h = await handoff.resolveSession(token);
      if (h) return { principal: h.principal, session: h.session, user: null, via: 'bearer', csrfOk: true };
    }
    if (!found) return { principal: { kind: 'anonymous' }, via: null, rejected: true };
    if (cookie && found.session.channel !== 'ADMIN_WEB') return { principal: { kind: 'anonymous' }, via: null, rejected: true };
    const via = bearer ? 'bearer' : 'cookie';
    let csrfOk = true;
    if (via === 'cookie' && !SAFE_METHODS.has(req.method)) {
      const sent = req.headers['x-csrf-token'];
      csrfOk = typeof sent === 'string' && constantTimeEqual(sent, csrfTokenFor(config.sessionHmacSecret, String(found.session._id)));
    }
    return { principal: found.principal, session: found.session, user: found.user, via, csrfOk };
  };
}
