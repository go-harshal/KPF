// RFC 7807-style error body matching components.schemas.Problem in the OpenAPI contract.
export class ApiError extends Error {
  constructor(status, code, title, detail, extra = {}) {
    super(title);
    this.headers = extra.headers; // for example { 'Retry-After': '60' }
    this.meta = extra.meta;
    this.status = status;
    this.code = code;
    this.title = title;
    this.detail = detail;
  }
}
export function problem({ status, code, title, detail, requestId, meta }) {
  const body = { type: `https://errors.kpf.invalid/${code}`, title, status, code, requestId };
  if (detail !== undefined) body.detail = detail;
  if (meta !== undefined) body.meta = meta;
  return body;
}
