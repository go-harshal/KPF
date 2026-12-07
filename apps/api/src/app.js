import express from 'express';
import { requestId } from './middleware/requestId.js';
import { notFound, errorHandler } from './middleware/errors.js';
import { healthRouter } from './routes/health.js';

export function createApp({ version = '0.0.0', log = () => {} } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(requestId);
  app.use((req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
    next();
  });
  app.use('/api/v1', express.json({ limit: '1mb' }), healthRouter(version));
  app.use(notFound);
  app.use(errorHandler(log));
  return app;
}
