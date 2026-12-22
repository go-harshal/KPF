import assert from 'node:assert/strict';
import test from 'node:test';
import { checkContactForm } from '../lib/contact-rules.js';

test('WhatsApp setting: a ten-digit Indian mobile gets +91, English is required, Hindi is optional', () => {
  assert.deepEqual(checkContactForm({ number: '98765 43210', en: ' Hello ', hi: '' }), {
    ok: true,
    value: { number: '+919876543210', message: { en: 'Hello' } },
  });
  assert.deepEqual(checkContactForm({ number: '+91-98765-43210', en: 'Hi', hi: 'नमस्ते' }).value.message, { en: 'Hi', hi: 'नमस्ते' });
  for (const number of ['', '12345', '1234567890', '0987654321', 'abc'])
    assert.deepEqual(checkContactForm({ number, en: 'Hi' }), { ok: false, problem: 'number' }, number);
  for (const en of ['', '  ', 'x'.repeat(201), 'two\nlines'])
    assert.deepEqual(checkContactForm({ number: '9876543210', en }), { ok: false, problem: 'message' }, en);
});
