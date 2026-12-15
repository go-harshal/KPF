import test from 'node:test';
import assert from 'node:assert/strict';
import { CHANNELS, EVENTS, eventOf, placeholdersIn, templateProblems } from '../src/notifications/events.js';

test('every event has a unique key, a known audience and unique placeholders', () => {
  assert.equal(new Set(EVENTS.map((e) => e.key)).size, EVENTS.length);
  for (const e of EVENTS) {
    assert.ok(['CUSTOMER', 'STAFF'].includes(e.audience), e.key);
    assert.equal(new Set(e.placeholders).size, e.placeholders.length, e.key);
    assert.match(e.key, /^[A-Z_]+$/);
  }
  assert.deepEqual([...CHANNELS], ['IN_APP', 'PUSH', 'EMAIL']);
});

test('no placeholder can carry a contact detail, password, token or payment credential', () => {
  const all = new Set(EVENTS.flatMap((e) => e.placeholders));
  for (const bad of ['email', 'mobile', 'phone', 'password', 'token', 'address', 'gstin', 'cardNumber']) assert.ok(!all.has(bad), bad);
});

test('placeholders are read in order of first use', () => {
  assert.deepEqual(placeholdersIn('Hi {{customerName}}, order {{orderNumber}}. Thanks {{customerName}}'), ['customerName', 'orderNumber']);
  assert.deepEqual(placeholdersIn('no names here'), []);
});

test('a template may only use the placeholders of its own event', () => {
  assert.deepEqual(templateProblems('ORDER_PLACED', { subject: 'Order {{orderNumber}}', body: 'Hi {{customerName}}' }), []);
  assert.deepEqual(templateProblems('ORDER_PLACED', { body: 'Pay {{amount}}' }), ['PLACEHOLDER_NOT_ALLOWED:amount']);
  assert.deepEqual(templateProblems('LOW_STOCK_ALERT', { body: '{{productName}} is down to {{quantity}}' }), []);
  assert.deepEqual(templateProblems('NOPE', { body: 'x' }), ['EVENT_UNKNOWN']);
  assert.deepEqual(templateProblems('ORDER_PLACED', { body: 'Hi {{customerName' }), ['BRACES_NOT_BALANCED']);
  assert.deepEqual(templateProblems('ORDER_PLACED', { body: 'Hi customerName}' }), ['BRACES_NOT_BALANCED']);
  assert.equal(eventOf('ORDER_PLACED').audience, 'CUSTOMER');
  assert.equal(eventOf('LOW_STOCK_ALERT').audience, 'STAFF');
});
