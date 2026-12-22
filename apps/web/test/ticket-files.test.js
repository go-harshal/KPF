import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkTicketFile, ticketFileUrl, TICKET_FILE_MAX_BYTES } from '../lib/ticket-files.js';
import { ticketBody } from '../lib/ticket-create.js';

test('pictures and PDF up to 10 MB are accepted; anything else is named', () => {
  assert.deepEqual(checkTicketFile({ name: 'a.JPG', type: 'image/jpeg', size: 10 }), { ok: true });
  assert.deepEqual(checkTicketFile({ name: 'bill.pdf', type: 'application/pdf', size: TICKET_FILE_MAX_BYTES }), { ok: true });
  assert.equal(checkTicketFile({ name: 'a.svg', type: 'image/svg+xml', size: 10 }).reason, 'TYPE_NOT_ALLOWED');
  assert.equal(checkTicketFile({ name: 'a.exe', type: 'application/pdf', size: 10 }).reason, 'EXTENSION_MISMATCH');
  assert.equal(checkTicketFile({ name: 'a.png', type: 'image/png', size: 0 }).reason, 'SIZE_NOT_VALID');
  assert.equal(checkTicketFile({ name: 'a.png', type: 'image/png', size: TICKET_FILE_MAX_BYTES + 1 }).reason, 'FILE_TOO_LARGE');
  assert.equal(ticketFileUrl('a/b'), '/bff/api/assets/a%2Fb/content');
});

test('a new ticket carries the uploaded files only when there are some', () => {
  const form = { title: 'Title here', description: 'A long enough text.', category: 'Other', priority: 'NORMAL' };
  assert.equal('attachmentAssetIds' in ticketBody({ ...form, attachmentAssetIds: [] }).body, false);
  assert.deepEqual(ticketBody({ ...form, attachmentAssetIds: ['x'] }).body.attachmentAssetIds, ['x']);
});
