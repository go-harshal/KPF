// Runs before every page: a fresh one-time value and the Content-Security-Policy that names it (lib/csp.js). Next.js reads the
// value from the request header and puts it on its own scripts. Pages must be rendered per request for this; the root layout is.
import { NextResponse } from 'next/server';
import { contentSecurityPolicy } from './lib/csp.js';

export function proxy(request) {
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const policy = contentSecurityPolicy(nonce, { development: process.env.NODE_ENV === 'development' });
  const headers = new Headers(request.headers);
  headers.set('x-nonce', nonce);
  headers.set('content-security-policy', policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('content-security-policy', policy);
  return response;
}

// The API passthrough (/bff) sets its own headers; static files carry no scripts of their own.
export const config = { matcher: ['/((?!bff/|_next/static|_next/image|icon.png|favicon.ico).*)'] };
