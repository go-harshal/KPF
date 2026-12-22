import test from 'node:test';
import assert from 'node:assert/strict';
import { messages } from '../lib/i18n.js';
import { checkCorrection } from '../lib/correction-rules.js';

const empty = {
  mobile: '',
  businessName: '',
  reason: 'Customer asked at the counter',
  stateId: '',
  districtId: '',
  talukaId: '',
  villageCityId: '',
  pinCodeId: '',
  addressLine1: '',
  addressLine2: '',
  landmark: '',
};
const places = { stateId: 's', districtId: 'd', talukaId: 't', villageCityId: 'v', pinCodeId: 'p' };
const run = (patch, withAddress = false) => checkCorrection({ ...empty, ...patch }, { version: 4, withAddress });

test('only what was filled in is sent, with the version that was on screen (D-0269)', () => {
  assert.deepEqual(run({ mobile: '98765 43210' }).body, { expectedVersion: 4, reason: empty.reason, mobile: '9876543210' });
  assert.deepEqual(run({ businessName: '  New Traders ' }).body, { expectedVersion: 4, reason: empty.reason, businessName: 'New Traders' });
});

test('a short reason, a bad number, a one-letter name and an empty form are refused before sending', () => {
  assert.equal(run({ reason: 'no', mobile: '9876543210' }).problem, 'cad_reason');
  assert.equal(run({ mobile: '12345' }).problem, 'cad_mobile');
  assert.equal(run({ businessName: 'A' }).problem, 'cad_business');
  assert.equal(run({}).problem, 'cad_nothing');
});

test('the address is sent only for a rejected sign-up, and only when it is complete', () => {
  assert.equal(run({ ...places, addressLine1: '12 Station Road' }).problem, 'cad_nothing');
  assert.equal(run({ stateId: 's' }, true).problem, 'cad_address');
  assert.deepEqual(run({ ...places, addressLine1: ' 12 Station Road ' }, true).body.address, {
    ...places,
    addressLine1: '12 Station Road',
  });
});

test('every message the form can show exists in English and Hindi', () => {
  const keys = ['cad_reason', 'cad_mobile', 'cad_business', 'cad_address', 'cad_nothing', 'cad_inUse', 'cad_changed'];
  keys.push('cad_notServed', 'cad_denied', 'cad_cancelled', 'cad_failed', 'cad_open', 'cad_title', 'cad_help', 'cad_helpRejected');
  for (const lang of ['en', 'hi']) for (const key of keys) assert.ok(messages[lang][key], `${lang}.${key}`);
});
