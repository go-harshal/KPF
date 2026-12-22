import assert from 'node:assert/strict';
import test from 'node:test';
import { NOTIFY_EVENTS } from '../lib/notify-events.js';
import { SUGGESTIONS } from '../lib/notify-suggestions.js';
import {
  canSwitchOn,
  checkTemplate,
  indexTemplates,
  notifyFailure,
  suggestionFor,
  toggleChannel,
  unpublishedReason,
  usedPlaceholders,
} from '../lib/notify-rules.js';

test('every event has a suggested text in both languages that only uses its own placeholders and passes the rules', () => {
  for (const e of NOTIFY_EVENTS) {
    for (const lang of ['en', 'hi']) {
      const s = suggestionFor(e.key, lang);
      assert.ok(s?.subject && s?.body, `${e.key} ${lang}`);
      for (const channel of ['IN_APP', 'PUSH', 'EMAIL'])
        assert.deepEqual(checkTemplate(e.key, channel, s), [], `${e.key} ${lang} ${channel}`);
    }
  }
  assert.deepEqual(Object.keys(SUGGESTIONS).sort(), NOTIFY_EVENTS.map((e) => e.key).sort());
});

test('no suggestion contains a phone number, web address or e-mail address', () => {
  for (const [key, v] of Object.entries(SUGGESTIONS))
    for (const lang of ['en', 'hi']) assert.ok(!/\d{6,}|https?:|@/.test(`${v[lang].subject} ${v[lang].body}`), key);
});

test('placeholders are read in order; the template check names every problem', () => {
  assert.deepEqual(usedPlaceholders('Hi {{customerName}}, {{orderNumber}}, {{customerName}}'), ['customerName', 'orderNumber']);
  assert.deepEqual(checkTemplate('ORDER_PLACED', 'IN_APP', { body: 'Hi {{customerName}}' }), []);
  assert.deepEqual(checkTemplate('ORDER_PLACED', 'IN_APP', { body: '  ' }), ['BODY']);
  assert.deepEqual(checkTemplate('ORDER_PLACED', 'EMAIL', { body: 'x' }), ['SUBJECT']);
  assert.deepEqual(checkTemplate('ORDER_PLACED', 'PUSH', { body: 'Pay {{amount}}' }), ['PLACEHOLDER:amount']);
  assert.deepEqual(checkTemplate('ORDER_PLACED', 'PUSH', { body: 'Hi {{customerName}' }), ['BRACES']);
  assert.deepEqual(checkTemplate('NOPE', 'PUSH', { body: 'x' }), ['EVENT']);
});

test('saved templates are found by event, channel and language', () => {
  const m = indexTemplates([{ key: 'ORDER_PLACED', channel: 'PUSH', language: 'hi', status: 'DRAFT' }]);
  assert.equal(m.get('ORDER_PLACED|PUSH|hi').status, 'DRAFT');
  assert.equal(m.get('ORDER_PLACED|PUSH|en'), undefined);
});

test('turning channels on and off keeps the fixed order and switches an empty route off', () => {
  const r = { event: 'ORDER_PLACED', channels: ['EMAIL'], enabled: true };
  assert.deepEqual(toggleChannel(r, 'IN_APP').channels, ['IN_APP', 'EMAIL']);
  assert.deepEqual(toggleChannel(r, 'EMAIL'), { event: 'ORDER_PLACED', channels: [], enabled: false });
  assert.equal(canSwitchOn({ channels: [] }), false);
  assert.equal(canSwitchOn({ channels: ['PUSH'] }), true);
});

test('the not-published reason and failures are understood', () => {
  assert.deepEqual(unpublishedReason('TEMPLATE_NOT_PUBLISHED:EMAIL:hi'), { channel: 'EMAIL', language: 'hi' });
  assert.equal(unpublishedReason('SOMETHING'), null);
  assert.equal(notifyFailure(412), 'stale');
  assert.equal(notifyFailure(409, 'PROVIDER_CREDENTIALS_NOT_CONFIGURED'), 'noCredentials');
  assert.equal(notifyFailure(409, 'TEMPLATE_NOT_PUBLISHED'), 'unpublished');
  assert.equal(notifyFailure(403, 'STEP_UP_CANCELLED'), 'cancelled');
  assert.equal(notifyFailure(403), 'denied');
  assert.equal(notifyFailure(0), 'network');
  assert.equal(notifyFailure(500), 'failed');
});

test('switching notices on writes only empty slots and turns on only events never set up (D-0296)', async () => {
  const { starterPlan, indexTemplates } = await import('../lib/notify-rules.js');
  const { NOTIFY_EVENTS } = await import('../lib/notify-events.js');
  const routes = NOTIFY_EVENTS.map((e) => ({ event: e.key, channels: [], enabled: false }));
  const all = starterPlan(indexTemplates([]), routes);
  assert.equal(all.writes.length, NOTIFY_EVENTS.length * 2, 'every event has suggested wording in both languages');
  assert.equal(all.switchedOn, NOTIFY_EVENTS.length);
  assert.ok(all.routes.every((r) => r.enabled && r.channels.join() === 'IN_APP'));
  const mine = indexTemplates([{ key: 'ORDER_PLACED', channel: 'IN_APP', language: 'en', status: 'DRAFT' }]);
  const kept = routes.map((r) => (r.event === 'ORDER_APPROVED' ? { ...r, channels: ['EMAIL'] } : r));
  const some = starterPlan(mine, kept);
  assert.equal(
    some.writes
      .filter((w) => w.event === 'ORDER_PLACED')
      .map((w) => w.language)
      .join(),
    'hi',
    'the draft is left alone',
  );
  assert.equal(some.routes.find((r) => r.event === 'ORDER_PLACED').enabled, false, 'unpublished text is not switched on');
  assert.deepEqual(
    some.routes.find((r) => r.event === 'ORDER_APPROVED'),
    { event: 'ORDER_APPROVED', channels: ['EMAIL'], enabled: false },
  );
});
