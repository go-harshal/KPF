import { readFile } from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkNewPassword, draftPatch, publicFailure, readPublicToken, submitBody, customerResetBody } from '../lib/public-rules.js';

test('P1-561 the public pages read the token only from after "#", check the password and name what went wrong', () => {
  assert.equal(readPublicToken('#token=' + 'a'.repeat(43)), 'a'.repeat(43));
  assert.equal(readPublicToken('?token=' + 'a'.repeat(43)), '');
  assert.deepEqual(checkNewPassword({ password: 'short', confirm: 'short' }), ['PASSWORD_SHORT']);
  assert.deepEqual(checkNewPassword({ password: 'a long enough one', confirm: 'different' }), ['PASSWORD_MATCH']);
  assert.deepEqual(checkNewPassword({ password: 'a long enough one', confirm: 'a long enough one' }), []);
  assert.equal(publicFailure(410, 'HANDOFF_LINK_INVALID'), 'dead');
  assert.equal(publicFailure(400, 'LINK_INVALID_OR_EXPIRED'), 'dead');
  assert.equal(publicFailure(401, 'UNAUTHENTICATED'), 'ended');
  assert.equal(publicFailure(429, null), 'slow');
  assert.equal(publicFailure(409, 'EMAIL_NOT_VERIFIED'), 'emailNotVerified');
  assert.equal(publicFailure(500, null), 'failed');
});

test('P1-562 only changed details are sent, and the sign-up is sent with the accepted document versions', () => {
  const draft = { version: 3, fullName: 'Asha', mobile: '9999999999', email: 'a@b.in', businessName: 'Asha Foods' };
  assert.equal(draftPatch(draft, { fullName: 'Asha', mobile: '', email: 'a@b.in', businessName: 'Asha Foods' }), null);
  assert.deepEqual(draftPatch(draft, { ...draft, email: ' new@b.in ' }), { expectedVersion: 3, email: 'new@b.in' });
  assert.deepEqual(submitBody({ password: 'p', termsVersion: '2', privacyVersion: '1', language: 'hi', version: 3 }), {
    password: 'p',
    consent: { accepted: true, termsVersion: '2', privacyNoticeVersion: '1', language: 'hi' },
    expectedVersion: 3,
  });
});

test('the customer password reset sends the fields the contract names (the page once sent the staff field name and was refused)', async () => {
  const contract = JSON.parse(
    await readFile(new URL('../../../03_api_contract/KPF_OpenAPI_3.1.1_Complete_Contract_v1.1.json', import.meta.url), 'utf8'),
  );
  const schema = contract.components.schemas.PasswordResetRequest;
  const body = customerResetBody({ token: 't'.repeat(43), password: 'p'.repeat(14) });
  assert.deepEqual(Object.keys(body).sort(), [...schema.required].sort());
  assert.equal(body.token, 't'.repeat(43));
});
