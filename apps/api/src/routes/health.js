import { Router } from 'express';
// Implements get_health from the OpenAPI v1.1 contract. Liveness only: no config or dependency detail.
export function healthRouter(version) {
  const r = Router();
  r.get('/health', (req, res) => {
    res.locals.operationId = 'get_health';
    res.json({ data: { status: 'ok', version, time: new Date().toISOString() }, requestId: req.id });
  });
  return r;
}
