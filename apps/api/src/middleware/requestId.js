import { randomUUID } from 'node:crypto';
const SAFE = /^[A-Za-z0-9._-]{8,64}$/;
export function requestId(req, res, next) {
  const incoming = req.get('x-request-id');
  req.id = incoming && SAFE.test(incoming) ? incoming : randomUUID();
  res.set('X-Request-Id', req.id);
  next();
}
