import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ticketBody } from '../lib/ticket-create.js';

test('a new ticket needs a subject and details of the allowed length, and names a customer only when one is chosen', () => {
  const form = { title: ' Gate was closed ', description: 'Customer found the gate closed at 9.', category: 'Other', priority: 'HIGH' };
  assert.deepEqual(ticketBody({ ...form, customerId: '' }).body, {
    title: 'Gate was closed',
    description: 'Customer found the gate closed at 9.',
    category: 'Other',
    priority: 'HIGH',
  });
  assert.equal(ticketBody({ ...form, customerId: 'c1' }).body.customerId, 'c1');
  assert.deepEqual(ticketBody({ ...form, title: 'abc', description: 'short' }), { body: null, problems: ['TITLE', 'DESCRIPTION'] });
  assert.deepEqual(ticketBody({ ...form, title: 'x'.repeat(161) }).problems, ['TITLE']);
});
