// Response conformance: checks what the API actually sent against what the OpenAPI v1.1 contract declares for that operation, status
// and media type. It exists to catch drift between code and contract; it is a TEST AID and is never wired into a running service:
// createApp() installs it only when a caller passes it explicitly, and no environment variable turns it on.
//
// A violation names the operation, the status, the kind of problem and the JSON paths and rule names involved. It never carries a
// response value, so a test log cannot leak customer data through this module.
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { loadContract } from './validators.js';

const escapePointer = (s) => s.replaceAll('~', '~0').replaceAll('/', '~1');
const pointer = (...tokens) => tokens.map((t) => encodeURIComponent(escapePointer(String(t)))).join('/');
const baseType = (contentType) =>
  String(contentType ?? '')
    .split(';')[0]
    .trim()
    .toLowerCase();

// 501 NOT_IMPLEMENTED is how an operation without a handler answers after authorisation. The contract rightly does not declare it,
// so it is reported as its own kind and tolerated by default instead of being counted as drift.
export const KINDS = Object.freeze({
  UNDECLARED_STATUS: 'UNDECLARED_STATUS',
  UNDECLARED_MEDIA_TYPE: 'UNDECLARED_MEDIA_TYPE',
  BODY_SHOULD_BE_EMPTY: 'BODY_SHOULD_BE_EMPTY',
  SCHEMA_MISMATCH: 'SCHEMA_MISMATCH',
  NOT_IMPLEMENTED: 'NOT_IMPLEMENTED',
});

export function createResponseChecker(doc = loadContract()) {
  const ajv = new Ajv2020({ strict: false, allErrors: true, validateFormats: true });
  addFormats(ajv);
  ajv.addSchema(doc, 'kpf');

  const byOperation = new Map();
  const matchers = [];
  for (const [path, item] of Object.entries(doc.paths)) {
    for (const [method, op] of Object.entries(item)) {
      if (!op?.operationId) continue;
      const declared = new Map();
      for (const [status, response] of Object.entries(op.responses ?? {})) {
        // A response is either written inline under the operation or points at components/responses/<Name>.
        const base = response.$ref ? response.$ref.replace(/^#\//, '').split('/') : ['paths', path, method, 'responses', status];
        const resolved = response.$ref ? doc.components.responses[response.$ref.split('/').pop()] : response;
        const media = new Map();
        for (const [type, entry] of Object.entries(resolved.content ?? {})) {
          const schema = entry?.schema;
          media.set(
            type.toLowerCase(),
            schema ? ajv.compile({ $ref: `kpf#/${base.map((t) => pointer(t)).join('/')}/content/${pointer(type)}/schema` }) : null,
          );
        }
        declared.set(status, media);
      }
      byOperation.set(op.operationId, { method: method.toUpperCase(), path, declared });
      const params = path.split('/').filter((s) => s.startsWith('{')).length;
      matchers.push({
        operationId: op.operationId,
        method: method.toUpperCase(),
        params,
        re: new RegExp(`^${path.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{[^}]+\}/g, '[^/]+')}$`),
      });
    }
  }

  // Used only when the gate never ran (for example a malformed JSON body is refused before routing). Prefers the route with the
  // fewest path parameters so "/admin/users/export" is not taken for "/admin/users/{id}".
  function operationFor(method, path) {
    const hits = matchers.filter((m) => m.method === method && m.re.test(path)).sort((a, b) => a.params - b.params);
    return hits[0]?.operationId;
  }

  function statusEntry(declared, status) {
    return declared.get(String(status)) ?? declared.get(`${String(status)[0]}XX`) ?? declared.get('default');
  }

  function check({ operationId, status, contentType, body, hasBody }) {
    const op = byOperation.get(operationId);
    if (!op) return [{ operationId, status, kind: KINDS.UNDECLARED_STATUS, detail: 'operation is not in the contract' }];
    const media = statusEntry(op.declared, status);
    if (!media) {
      const kind = Number(status) === 501 ? KINDS.NOT_IMPLEMENTED : KINDS.UNDECLARED_STATUS;
      return [{ operationId, status, kind, detail: `status ${status} is not declared` }];
    }
    if (media.size === 0) {
      return hasBody
        ? [{ operationId, status, kind: KINDS.BODY_SHOULD_BE_EMPTY, detail: 'the contract declares no body for this status' }]
        : [];
    }
    const type = baseType(contentType);
    if (!media.has(type)) {
      return [
        {
          operationId,
          status,
          kind: KINDS.UNDECLARED_MEDIA_TYPE,
          detail: `media type "${type || 'none'}" is not declared (declared: ${[...media.keys()].join(', ')})`,
        },
      ];
    }
    const validate = media.get(type);
    // Only JSON bodies are checked structurally; other declared types (for example an export file) are checked for media type only.
    if (!validate || !type.includes('json')) return [];
    if (validate(body)) return [];
    return [
      {
        operationId,
        status,
        kind: KINDS.SCHEMA_MISMATCH,
        detail: validate.errors.slice(0, 10).map((e) => {
          const extra = e.params?.missingProperty ?? e.params?.additionalProperty;
          return `${e.instancePath || '/'} ${e.keyword}${extra ? ` "${extra}"` : ''}`;
        }),
      },
    ];
  }

  return { check, operationFor, operationIds: [...byOperation.keys()] };
}

// Express middleware. Wraps res.json to remember the body that was sent, then checks the finished response once. Violations are
// pushed onto the array it returns, so a test can assert on it after the run. Responses that match no contract operation at all
// (an unknown URL answering 404) are counted in `unrouted`, not treated as violations.
export function createConformanceMiddleware({ checker = createResponseChecker(), tolerate = [KINDS.NOT_IMPLEMENTED] } = {}) {
  const violations = [];
  const tolerated = [];
  const stats = { checked: 0, unrouted: 0 };
  const middleware = (req, res, next) => {
    let sent;
    let hasBody = false;
    const json = res.json.bind(res);
    res.json = (body) => {
      hasBody = true;
      // Compare what a client will receive: JSON round trip drops undefined fields and turns dates into strings.
      sent = JSON.parse(JSON.stringify(body));
      return json(body);
    };
    res.on('finish', () => {
      const path = (req.originalUrl ?? req.url).split('?')[0].replace(/^\/api\/v1/, '') || '/';
      const operationId = res.locals.operationId ?? checker.operationFor(req.method, path);
      if (!operationId) {
        stats.unrouted += 1;
        return;
      }
      stats.checked += 1;
      for (const v of checker.check({ operationId, status: res.statusCode, contentType: res.get('Content-Type'), body: sent, hasBody })) {
        (tolerate.includes(v.kind) ? tolerated : violations).push({ ...v, method: req.method, route: req.route?.path ?? path });
      }
    });
    next();
  };
  return { middleware, violations, tolerated, stats };
}
