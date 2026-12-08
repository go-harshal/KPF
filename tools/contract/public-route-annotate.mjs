// Writes the public-route policy (packages/shared/src/security/public-route-policy.js) into the OpenAPI document, so the
// contract and the numbers cannot drift apart. Called by migrate-v1.1.mjs. Pure function of (document, policy).
// Owner 2026-12-08 17:08 IST: "Do the recommended according to the best of your knowledge." The numbers were accepted at 17:46 IST (D-0082).
import { publicRoutes } from '../../packages/shared/src/index.js';

const METHODS = ['get', 'put', 'post', 'delete', 'patch'];

export function annotatePublicRoutes(d) {
  const S = d.components.schemas;
  S.PublicAcknowledgement = {
    type: 'object',
    required: ['requestId', 'message'],
    properties: {
      requestId: { type: 'string' },
      message: {
        type: 'string',
        description:
          'Fixed text per operation. Identical for an existing and a missing account; it never carries an account id, a status or a timestamp.',
      },
    },
    additionalProperties: false,
  };
  S.PublicAcknowledgementEnvelope = {
    type: 'object',
    required: ['data', 'requestId'],
    properties: { data: { $ref: '#/components/schemas/PublicAcknowledgement' }, requestId: { type: 'string' } },
    additionalProperties: false,
  };
  d.components.responses.PublicLinkInvalid = {
    description:
      'The link is not valid or has expired. One answer for an unknown, expired, already used or orphaned token, so the answer reveals nothing about any account.',
    content: { 'application/problem+json': { schema: { $ref: '#/components/schemas/Problem' } } },
  };
  const byId = new Map();
  for (const item of Object.values(d.paths)) for (const m of METHODS) if (item[m]?.operationId) byId.set(item[m].operationId, item[m]);
  let n = 0;
  for (const id of publicRoutes.PUBLIC_ROUTE_IDS) {
    const op = byId.get(id);
    if (!op) throw new Error(`public route ${id} is not in the contract`);
    const r = publicRoutes.PUBLIC_ROUTE_POLICY[id];
    // only the statuses that cannot reveal account or token state may leave these routes
    for (const code of Object.keys(op.responses)) if (!r.statuses.includes(Number(code))) delete op.responses[code];
    for (const s of r.statuses)
      if (!op.responses[String(s)] && s !== r.successStatus) throw new Error(`${id}: response ${s} missing from the contract`);
    const ok = op.responses[String(r.successStatus)];
    ok.description = 'Accepted. The same answer whether or not an account exists; carries a fixed message and the request id only.';
    ok.content = { 'application/json': { schema: { $ref: '#/components/schemas/PublicAcknowledgementEnvelope' } } };
    if (r.failure) op.responses[String(r.failure.status)] = { $ref: '#/components/responses/PublicLinkInvalid' };
    op['x-uniform-answer'] = true;
    op['x-rate-limit'] = publicRoutes.describeLimits(id);
    op['x-public-route-policy'] = {
      limits: r.limits.map((l) => ({ key: l.key === 'ip' ? 'ip-address' : 'email-address', max: l.max, windowSeconds: l.windowSeconds })),
      cooldownSeconds: r.cooldownSeconds,
      statuses: [...r.statuses],
      countedWhenAccountMissing: true,
      status: 'owner-accepted-2026-12-08',
    };
    op.description +=
      ' PUBLIC ROUTE RULE (PRD 7.4, D-0080): the answer is the same whether or not an account exists, only the statuses listed here can be returned, and every attempt is rate-limited and counted whether or not the account exists.' +
      (r.failure
        ? ' A token that is unknown, expired, used or tied to a missing account gets the one answer LINK_INVALID_OR_EXPIRED.'
        : '') +
      (r.note ? ` ${r.note}` : '');
    n++;
  }
  return { routes: n };
}
