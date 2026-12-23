// GAP-18-01: every operation for which the contract requires an Idempotency-Key must hand that key to its service. The handlers are
// built over stand-in services that only record what they are given, so a handler that forgets the header is caught here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';

const contract = JSON.parse(
  await readFile(new URL('../../../03_api_contract/KPF_OpenAPI_3.1.1_Complete_Contract_v1.1.json', import.meta.url)),
);
const deref = (p) =>
  p.$ref
    ? p.$ref
        .slice(2)
        .split('/')
        .reduce((o, k) => o[k], contract)
    : p;
const required = Object.values(contract.paths).flatMap((item) =>
  Object.values(item)
    .filter((op) => op?.operationId)
    .filter((op) =>
      [...(op.parameters ?? []), ...(item.parameters ?? [])]
        .map(deref)
        .some((p) => p.in === 'header' && p.name === 'Idempotency-Key' && p.required),
    )
    .map((op) => op.operationId),
);

const KEY = 'idem-key-marker-0123456789';
const carriesKey = (value, seen = new Set()) => {
  if (value === KEY) return true;
  if (!value || typeof value !== 'object' || seen.has(value)) return false;
  seen.add(value);
  return Object.values(value).some((v) => carriesKey(v, seen));
};

// any property is a stand-in, any call is recorded and answers with another stand-in
function standIn(calls) {
  const make = () =>
    new Proxy(function () {}, {
      get: (_, name) =>
        name === 'then'
          ? undefined
          : name === Symbol.iterator
            ? [][Symbol.iterator].bind([])
            : name === Symbol.toPrimitive
              ? () => ''
              : make(),
      apply: (_, __, args) => {
        calls.push(args);
        return make();
      },
    });
  return make();
}

const calls = [];
const handlers = {};
for (const file of await readdir(new URL('../src/handlers/', import.meta.url))) {
  const module = await import(new URL(`../src/handlers/${file}`, import.meta.url));
  for (const [name, create] of Object.entries(module)) {
    if (!/^create.*Handlers$/.test(name)) continue;
    const deps = new Proxy({}, { get: () => standIn(calls), has: () => true });
    Object.assign(handlers, create(deps));
  }
}

// Not built (they answer 501): the money operations that wait for invoices and the payment provider. When one is built it must leave
// this list, and the test below then checks it like the others. The last one is deprecated.
const NOT_BUILT = [
  'post_admin_cash_collections_id_approve',
  'post_admin_cash_collections_id_reject',
  'post_admin_cash_collections_id_dispute',
  'post_admin_cash_collections_id_reverse',
  'post_admin_cash_collections_id_correct',
  'post_admin_onboarding_drafts_id_submit',
];
// A repeat of these does no harm without a stored answer, so their services are not given the key.
const SAFE_TO_REPEAT = {
  put_cart: 'replaces the whole cart with what was sent',
  post_admin_onboarding_drafts_id_handoff: 'a second link is refused (409) while one is waiting; the link is shown once and never stored',
  post_admin_onboarding_drafts_id_handoff_revoke: 'a second revoke is refused (409) and changes nothing',
  post_handoff_submit: 'a successful submit ends the session, so a repeat is refused (401)',
  post_admin_payments_id_reconcile: 'it only records what the provider says now; a repeat changes nothing more',
  post_admin_imports_id_validate: 'validating again only rewrites the staged result and adds nothing to the data',
};

test('the contract names operations that need an idempotency key, and the lists above match the handlers', () => {
  assert.ok(required.length >= 60, `only ${required.length}`);
  for (const id of [...NOT_BUILT, ...Object.keys(SAFE_TO_REPEAT)]) assert.ok(required.includes(id), `${id} is not such an operation`);
  for (const id of NOT_BUILT) assert.ok(!handlers[id], `${id} is built now: take it off NOT_BUILT`);
});

for (const id of required.filter((op) => !NOT_BUILT.includes(op) && !SAFE_TO_REPEAT[op])) {
  test(`${id} hands the Idempotency-Key to its service`, async () => {
    assert.ok(handlers[id], 'no handler');
    calls.length = 0;
    const req = {
      get: (h) => (String(h).toLowerCase() === 'idempotency-key' ? KEY : undefined),
      headers: { 'idempotency-key': KEY },
      body: {},
      params: { id: '0123456789abcdef01234567' },
      query: {},
      id: 'test',
      cookies: {},
    };
    const user = { _id: '0123456789abcdef01234567', managementRole: 'SUPER_ADMIN', fullName: 'Test' };
    let error;
    try {
      await handlers[id].handle({ req, res: standIn(calls), user, principal: { kind: 'management', user }, ip: '127.0.0.1' });
    } catch (err) {
      error = err; // what the stand-in answers is nonsense, so a failure after the call is expected
    }
    assert.ok(carriesKey(calls), `the key was not passed on${error ? ` (the handler stopped with: ${error.message})` : ''}`);
  });
}
