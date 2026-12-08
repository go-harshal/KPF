import { ApiError, problem } from '@kpf/shared';
import { describeError } from '../logging/logger.js';

export function notFound(req, res) {
  res
    .status(404)
    .type('application/problem+json')
    .json(problem({ status: 404, code: 'NOT_FOUND', title: 'Not found', requestId: req.id }));
}
// Express 5 forwards async errors here. Never leak stack traces or internal messages.
export function errorHandler(log) {
  return (err, req, res, _next) => {
    if (err instanceof ApiError) {
      if (err.headers) res.set(err.headers);
      return res
        .status(err.status)
        .type('application/problem+json')
        .json(problem({ status: err.status, code: err.code, title: err.title, detail: err.detail, requestId: req.id, meta: err.meta }));
    }
    const status = err.type === 'entity.parse.failed' ? 400 : err.type === 'entity.too.large' ? 413 : 500;
    if (status === 500) log('error', { requestId: req.id, event: 'request.failed', ...describeError(err) });
    const code = { 400: 'BAD_REQUEST', 413: 'PAYLOAD_TOO_LARGE', 500: 'INTERNAL_ERROR' }[status];
    const title = { 400: 'Bad request', 413: 'Payload too large', 500: 'Internal error' }[status];
    res
      .status(status)
      .type('application/problem+json')
      .json(problem({ status, code, title, requestId: req.id }));
  };
}
