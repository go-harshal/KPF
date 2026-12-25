import express from 'express';
import { requestId } from './middleware/requestId.js';
import { accessLog } from './logging/access-log.js';
import { notFound, errorHandler } from './middleware/errors.js';
import { healthRouter } from './routes/health.js';
import { buildOperationRouter } from './http/operation-router.js';

// responseCheck is a test aid (see http/response-conformance.js): a middleware that compares every response with the contract.
// It is only ever passed in by a test, or set on testHooks by test code loaded before the tests; nothing in the environment or
// config switches it on.
export const testHooks = { responseCheck: null };

export function createApp({ version = '0.0.0', log = () => {}, operations, trustProxyHops = 0, responseCheck } = {}) {
  const app = express();
  app.disable('x-powered-by');
  // Client IP for rate limits and audit comes from X-Forwarded-For only for this many trusted proxy hops (the load balancer).
  app.set('trust proxy', trustProxyHops);
  app.use(requestId);
  app.use(accessLog(log));
  if (testHooks.responseCheck) app.use(testHooks.responseCheck);
  if (responseCheck) app.use(responseCheck);
  app.use((req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
    res.set('Cross-Origin-Resource-Policy', 'same-origin'); // for browsers; the phone app is not affected
    next();
  });
  // The Razorpay webhook is signed over the exact bytes sent, so those bytes are kept (for that one path only) next to the parsed body.
  const keepRaw = (req, _res, buf) => {
    if (req.path === '/webhooks/razorpay') req.rawBody = Buffer.from(buf);
  };
  app.use('/api/v1', express.json({ limit: '1mb', verify: keepRaw }), healthRouter(version));
  if (operations) app.use('/api/v1', buildOperationRouter(operations));
  app.use(notFound);
  app.use(errorHandler(log));
  return app;
}
