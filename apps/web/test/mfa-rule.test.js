import test from 'node:test';
import assert from 'node:assert/strict';
import { etagFromVersion, mfaAction, mfaFact, mfaWords } from '../lib/mfa-rule.js';
import { messages } from '../lib/i18n.js';

const person = (over) => ({
  id: 'u1',
  status: 'ACTIVE',
  managementRole: 'ASSISTANT_MANAGER',
  mfaRequired: false,
  mfaEnrolled: false,
  ...over,
});

test('mfa rule: nothing is said or offered when the API did not tell (anyone but Super Admin)', () => {
  for (const u of [undefined, null, {}, { managementRole: 'MARKETING', status: 'ACTIVE' }, { mfaRequired: 'yes' }]) {
    assert.equal(mfaFact(u), null);
    assert.equal(mfaAction(u), null);
  }
});

test('mfa rule: Super Admin and General Manager always use it, so nothing is offered for them', () => {
  for (const managementRole of ['SUPER_ADMIN', 'GENERAL_MANAGER']) {
    const u = person({ managementRole, mfaRequired: true, mfaEnrolled: true });
    assert.deepEqual(mfaFact(u), { always: true, required: true, enrolled: true });
    assert.equal(mfaAction(u), null);
  }
});

test('mfa rule: for Assistant Manager and Marketing the offer follows the state', () => {
  for (const managementRole of ['ASSISTANT_MANAGER', 'MARKETING']) {
    assert.equal(mfaAction(person({ managementRole })), 'on');
    assert.equal(mfaAction(person({ managementRole, mfaRequired: true })), 'off');
    assert.equal(mfaAction(person({ managementRole, mfaRequired: true, mfaEnrolled: true })), 'needsReset');
    // Not required but an authenticator is set up (a former General Manager): it can still be required.
    assert.equal(mfaAction(person({ managementRole, mfaEnrolled: true })), 'on');
  }
});

test('mfa rule: only an account that is in use, or waiting for its owner, can be changed', () => {
  assert.equal(mfaAction(person({ status: 'PENDING_ACTIVATION' })), 'on');
  for (const status of ['DEACTIVATED', 'SUSPENDED', 'REJECTED']) assert.equal(mfaAction(person({ status })), null, status);
});

test('mfa rule: the words say the rule first and the authenticator only where it matters, in both languages', () => {
  for (const lang of ['en', 'hi']) {
    const t = messages[lang];
    const words = (u) => mfaWords(mfaFact(u), t);
    assert.equal(words(person()), t.mq_stNot);
    assert.equal(words(person({ mfaRequired: true })), `${t.mq_stRequired} · ${t.mq_stNotSetUp}`);
    assert.equal(words(person({ mfaRequired: true, mfaEnrolled: true })), `${t.mq_stRequired} · ${t.mq_stSetUp}`);
    assert.equal(
      words(person({ managementRole: 'GENERAL_MANAGER', mfaRequired: true, mfaEnrolled: true })),
      `${t.mq_stAlways} · ${t.mq_stSetUp}`,
    );
    assert.equal(words(person({ mfaEnrolled: true })), `${t.mq_stNot} · ${t.mq_stSetUp}`);
    for (const key of [
      'mq_fact',
      'mq_stAlways',
      'mq_stRequired',
      'mq_stNot',
      'mq_stSetUp',
      'mq_stNotSetUp',
      'mq_goOn',
      'mq_goOff',
      'mq_needsReset',
    ])
      assert.ok(typeof t[key] === 'string' && t[key].length > 3, `${lang} ${key}`);
  }
});

test('mfa rule: an answer with a version but no ETag header still gives the next If-Match value', () => {
  assert.equal(etagFromVersion(3), '"3"');
  assert.equal(etagFromVersion(1), '"1"');
  for (const bad of [undefined, null, 0, -1, 1.5, '2', NaN]) assert.equal(etagFromVersion(bad), null);
});

test('mfa rule: every message the staff page can show after switching the rule exists in both languages', () => {
  for (const lang of ['en', 'hi']) {
    const t = messages[lang];
    for (const key of [
      'ud_help_mfaOn',
      'ud_help_mfaOff',
      'ud_msg_mfaOn',
      'ud_msg_mfaOff',
      'ud_msg_MFA_ENROLLED',
      'ud_msg_MFA_ALWAYS_REQUIRED',
      'ud_msg_ACCOUNT_NOT_IN_USE',
    ])
      assert.ok(typeof t[key] === 'string' && t[key].length > 10, `${lang} ${key}`);
  }
  assert.ok(/[ऀ-ॿ]/.test(messages.hi.mq_goOn) && !/[ऀ-ॿ]/.test(messages.en.mq_goOn));
});
