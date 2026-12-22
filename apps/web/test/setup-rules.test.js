import assert from 'node:assert/strict';
import test from 'node:test';
import { checkClaim, claimBody, groupSecret, recoveryText, setupFailure } from '../lib/setup-rules.js';

const ok = {
  email: ' owner@example.test ',
  token: 'x'.repeat(40),
  password: 'a-long-passphrase-1',
  confirm: 'a-long-passphrase-1',
  device: ' Office laptop ',
};

test('a good claim passes and is sent trimmed', () => {
  assert.deepEqual(checkClaim(ok), []);
  assert.deepEqual(claimBody(ok), {
    email: 'owner@example.test',
    setupToken: 'x'.repeat(40),
    newPassword: 'a-long-passphrase-1',
    deviceName: 'Office laptop',
  });
});

test('each mistake is named, in field order', () => {
  assert.deepEqual(checkClaim({ ...ok, email: 'nope' }), ['EMAIL']);
  assert.deepEqual(checkClaim({ ...ok, token: 'short' }), ['TOKEN']);
  assert.deepEqual(checkClaim({ ...ok, token: 'x'.repeat(513) }), ['TOKEN']);
  assert.deepEqual(checkClaim({ ...ok, password: 'short', confirm: 'short' }), ['PASSWORD_SHORT']);
  assert.deepEqual(checkClaim({ ...ok, confirm: 'a-long-passphrase-2' }), ['PASSWORD_MATCH']);
  assert.deepEqual(checkClaim({ ...ok, password: 'p'.repeat(257), confirm: 'p'.repeat(257) }), ['PASSWORD_LONG']);
  assert.deepEqual(checkClaim({ ...ok, device: ' a ' }), ['DEVICE']);
  assert.deepEqual(checkClaim({}), ['EMAIL', 'TOKEN', 'PASSWORD_SHORT', 'DEVICE']);
  // exactly 14 characters is enough
  assert.deepEqual(checkClaim({ ...ok, password: 'p'.repeat(14), confirm: 'p'.repeat(14) }), []);
  assert.deepEqual(checkClaim({ ...ok, password: 'p'.repeat(13), confirm: 'p'.repeat(13) }), ['PASSWORD_SHORT']);
});

test('the setup key is shown in groups of four; recovery codes become a plain numbered list', () => {
  assert.equal(groupSecret('JBSWY3DPEHPK3PXP'), 'JBSW Y3DP EHPK 3PXP');
  assert.equal(groupSecret('jb sw y3dp'), 'jbsw y3dp');
  assert.equal(groupSecret(undefined), '');
  assert.equal(recoveryText(['aaaa-1111', 'bbbb-2222'], 'Codes'), 'Codes\n\n01  aaaa-1111\n02  bbbb-2222\n');
});

test('answers map to a text key', () => {
  assert.equal(setupFailure(401, 'BOOTSTRAP_CLAIM_INVALID'), 'claimInvalid');
  assert.equal(setupFailure(401, 'MFA_CODE_INVALID'), 'wrongCode');
  assert.equal(setupFailure(401), 'signedOut');
  assert.equal(setupFailure(403, 'STEP_UP_REQUIRED'), 'signInAgain');
  assert.equal(setupFailure(409, 'MFA_ALREADY_ENROLLED'), 'alreadyEnrolled');
  assert.equal(setupFailure(409), 'conflict');
  assert.equal(setupFailure(410), 'claimClosed');
  assert.equal(setupFailure(422, 'PASSWORD_REJECTED'), 'passwordRejected');
  assert.equal(setupFailure(422), 'invalid');
  assert.equal(setupFailure(429), 'slow');
  assert.equal(setupFailure(423), 'locked');
  assert.equal(setupFailure(0), 'network');
  assert.equal(setupFailure(500), 'failed');
});
