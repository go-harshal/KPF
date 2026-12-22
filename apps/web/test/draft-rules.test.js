import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { canIssueLink, canRevokeLink, checkDraftForm, choosePlace, draftToForm, emptyDraft } from '../lib/draft-rules.js';

const id = (c) => c.repeat(24);
const filled = (over = {}) => ({
  ...emptyDraft(),
  fullName: 'Asha Sharma',
  businessName: 'Sharma Traders',
  mobile: '98765 43210',
  email: 'asha@example.in',
  types: ['TRADER'],
  stateId: id('a'),
  districtId: id('b'),
  talukaId: id('c'),
  villageCityId: id('d'),
  pinCodeId: id('e'),
  addressLine1: '12 Farm Road',
  ...over,
});

test('assisted sign-up: the body carries exactly the fields the contract names, the PIN code twice, and no password or consent', async () => {
  const contract = JSON.parse(
    await readFile(new URL('../../../03_api_contract/KPF_OpenAPI_3.1.1_Complete_Contract_v1.1.json', import.meta.url), 'utf8'),
  );
  const schema = contract.components.schemas.OnboardingDraftRequest;
  const r = checkDraftForm(filled({ gstin: '23abcde1234f1z5' }));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(Object.keys(r.body).sort(), [...schema.required].sort());
  assert.equal(r.body.marketingPinCodeId, r.body.address.pinCodeId);
  assert.equal(r.body.customerData.mobile, '9876543210');
  assert.equal(r.body.customerData.gstin, '23ABCDE1234F1Z5');
  assert.equal('alternateMobile' in r.body.customerData, false, 'an empty box is left out');
  assert.doesNotMatch(JSON.stringify(r.body), /password|consent/i);
});

test('assisted sign-up: each missing or wrong box is named', () => {
  const problems = (over) => checkDraftForm(filled(over)).problems;
  assert.deepEqual(problems({ mobile: '123' }), ['mobile']);
  assert.deepEqual(problems({ email: 'no' }), ['email']);
  assert.deepEqual(problems({ types: [] }), ['types']);
  assert.deepEqual(problems({ pinCodeId: '' }), ['place']);
  assert.deepEqual(problems({ gstin: 'ABC' }), ['gstin']);
});

test('assisted sign-up: choosing a place clears the places below it, and a saved draft never invents the masked values', () => {
  const next = choosePlace(filled(), 'districtId', id('f'));
  assert.deepEqual([next.stateId, next.districtId, next.talukaId, next.pinCodeId], [id('a'), id('f'), '', '']);
  const back = draftToForm({
    customer: { fullName: 'A', mobileMasked: '+91XXXXXX3210', email: 'a@b.in', addresses: [{ addressLine1: 'x road', pinCode: '455001' }] },
  });
  assert.equal(back.mobile, '');
  assert.equal(back.pinCodeId, '');
  assert.equal(back.addressLine1, 'x road');
});

test('assisted sign-up: a link is made only when none is in play, and cancelled only while one is', () => {
  for (const s of ['NOT_ISSUED', 'EXPIRED', 'REVOKED']) assert.deepEqual([canIssueLink(s), canRevokeLink(s)], [true, false]);
  for (const s of ['ACTIVE', 'REDEEMED']) assert.deepEqual([canIssueLink(s), canRevokeLink(s)], [false, true]);
  assert.deepEqual([canIssueLink('SUBMITTED'), canRevokeLink('SUBMITTED')], [false, false]);
});
