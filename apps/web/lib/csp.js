// The Content-Security-Policy of the portal's pages (PRD 21.2; D-0271). Only scripts and styles that carry this request's one-time
// value run, and everything is loaded from the portal itself, so injected text cannot become code or send data elsewhere.
// Built here so it can be tested without a server.
export function contentSecurityPolicy(nonce, { development = false } = {}) {
  return [
    "default-src 'self'",
    // the development server needs eval and inline styles for its error overlay and hot reload; a real build does not
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ''}`,
    `style-src 'self' ${development ? "'unsafe-inline'" : `'nonce-${nonce}'`}`,
    "img-src 'self' blob: data:",
    "font-src 'self'",
    "connect-src 'self'",
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}
