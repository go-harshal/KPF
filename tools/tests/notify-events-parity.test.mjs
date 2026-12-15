// The web copy of the notification events must match the server's list exactly (D-0184).
import assert from 'node:assert/strict';
import test from 'node:test';
import { EVENTS, CHANNELS, LANGUAGES } from '../../apps/api/src/notifications/events.js';
import { NOTIFY_EVENTS, NOTIFY_CHANNELS, NOTIFY_LANGUAGES } from '../../apps/web/lib/notify-events.js';

test('web and server list the same events, audiences and placeholders', () => {
  assert.deepEqual(
    NOTIFY_EVENTS,
    EVENTS.map((e) => ({ key: e.key, audience: e.audience, placeholders: [...e.placeholders] })),
  );
  assert.deepEqual(NOTIFY_CHANNELS, [...CHANNELS]);
  assert.deepEqual(NOTIFY_LANGUAGES, [...LANGUAGES]);
});
