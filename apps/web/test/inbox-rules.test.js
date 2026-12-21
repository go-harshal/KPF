import test from 'node:test';
import assert from 'node:assert/strict';
import { badgeText, pick, safeLink } from '../lib/inbox-rules.js';
import { messages } from '../lib/i18n.js';

test('P1-486 a staff notice link is followed only when it is a portal order, ticket or stock page', () => {
  assert.equal(safeLink('/portal/orders/66a1b2c3'), '/portal/orders/66a1b2c3');
  assert.equal(safeLink('/portal/tickets/abc_DEF-1'), '/portal/tickets/abc_DEF-1');
  assert.equal(safeLink('/portal/inventory'), '/portal/inventory');
  for (const bad of [
    'https://evil.example/portal/orders/1',
    '//evil.example',
    '/portal/orders/',
    '/portal/orders/1/../..',
    '/portal/users/1',
    '/portal/inventory/x',
    'javascript:alert(1)',
    '',
    null,
    undefined,
    5,
  ]) {
    assert.equal(safeLink(bad), null, String(bad));
  }
});

test('P1-487 the notice text shows in the page language and falls back to the other one', () => {
  assert.equal(pick({ en: 'Hello', hi: 'नमस्ते' }, 'hi'), 'नमस्ते');
  assert.equal(pick({ en: 'Hello', hi: '' }, 'hi'), 'Hello');
  assert.equal(pick(undefined, 'en'), '');
});

test('P1-488 the bell shows no number at zero, the count below a full page and a plus sign at a full page', () => {
  assert.equal(badgeText(0), '');
  assert.equal(badgeText(3), '3');
  assert.equal(badgeText(24), '24');
  assert.equal(badgeText(25), '25+');
});

test('P1-489 the inbox words exist in English and Hindi', () => {
  const keys = Object.keys(messages.en).filter((k) => k.startsWith('inbox_'));
  assert.ok(keys.length >= 12);
  for (const k of keys) assert.ok(messages.hi[k], `Hindi ${k}`);
});
