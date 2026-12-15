import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanRoutes, fullRoutes } from '../src/services/notification-config-service.js';
import { EVENTS } from '../src/notifications/events.js';

test('the routing table always lists every event; events not set up are off with no channel', () => {
  const t = fullRoutes(undefined);
  assert.equal(t.length, EVENTS.length);
  assert.ok(t.every((r) => r.enabled === false && r.channels.length === 0));
  const some = fullRoutes([{ event: 'ORDER_PLACED', channels: ['EMAIL', 'IN_APP'], enabled: true }]);
  assert.deepEqual(
    some.find((r) => r.event === 'ORDER_PLACED'),
    { event: 'ORDER_PLACED', channels: ['IN_APP', 'EMAIL'], enabled: true },
  );
});

test('a routing request is checked event by event', () => {
  const ok = cleanRoutes([{ event: 'ORDER_PLACED', channels: ['PUSH'], enabled: true }]);
  assert.equal(ok.length, EVENTS.length);
  const refusal = (routes) => {
    try {
      cleanRoutes(routes);
    } catch (e) {
      return e.meta?.errors?.[0]?.message ?? e.message;
    }
    return 'accepted';
  };
  assert.equal(refusal([{ event: 'NOPE', channels: [], enabled: false }]), 'EVENT_UNKNOWN');
  assert.equal(refusal([{ event: 'ORDER_PLACED', channels: ['SMS'], enabled: false }]), 'CHANNELS_NOT_VALID');
  assert.equal(refusal([{ event: 'ORDER_PLACED', channels: ['PUSH', 'PUSH'], enabled: false }]), 'CHANNELS_NOT_VALID');
  assert.equal(refusal([{ event: 'ORDER_PLACED', channels: [], enabled: true }]), 'CHANNEL_REQUIRED_WHEN_ON');
  assert.equal(refusal([{ event: 'ORDER_PLACED', channels: [], enabled: 'yes' }]), 'MUST_BE_TRUE_OR_FALSE');
  const twice = { event: 'ORDER_PLACED', channels: [], enabled: false };
  assert.equal(refusal([twice, twice]), 'EVENT_REPEATED');
  assert.equal(refusal('nope'), 'ROUTES_NOT_VALID');
});
