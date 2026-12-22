import assert from 'node:assert/strict';
import test from 'node:test';
import { languageAfterSignIn, notePick, takePick } from '../lib/lang-choice.js';

test('after sign-in the saved language is shown, unless one was just chosen here: then it is saved to the account', () => {
  assert.deepEqual(languageAfterSignIn({ picked: false, current: 'en', saved: 'hi' }), { save: null, apply: 'hi' });
  assert.deepEqual(languageAfterSignIn({ picked: false, current: 'hi', saved: undefined }), { save: null, apply: null });
  assert.deepEqual(languageAfterSignIn({ picked: true, current: 'hi', saved: 'en' }), { save: 'hi', apply: null });
  assert.deepEqual(languageAfterSignIn({ picked: true, current: 'en', saved: 'en' }), { save: null, apply: null });
  notePick();
  assert.equal(takePick(), true);
  assert.equal(takePick(), false);
});
