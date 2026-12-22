import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildValidateRequest,
  canPost,
  checkCsvFile,
  fileProblemKey,
  guessMapping,
  headingsOf,
  importFailure,
  IMPORT_KINDS,
  TEMPLATE_CSV,
} from '../lib/import-rules.js';
import { messages } from '../lib/i18n.js';

test('the template is headings only, with no sample rows', () => {
  assert.equal(TEMPLATE_CSV, 'sku,variant_code,quantity\r\n');
});

test('a file must end in .csv and be between 1 byte and 10 MiB', () => {
  assert.equal(checkCsvFile({ name: 'stock.csv', size: 10 }).ok, true);
  assert.equal(checkCsvFile({ name: 'stock.CSV', size: 10 }).ok, true);
  assert.equal(checkCsvFile({ name: 'stock.xlsx', size: 10 }).reason, 'EXTENSION_MISMATCH');
  assert.equal(checkCsvFile({ name: 'csv', size: 10 }).reason, 'EXTENSION_MISMATCH');
  assert.equal(checkCsvFile({ name: 'a.csv', size: 0 }).reason, 'SIZE_NOT_VALID');
  assert.equal(checkCsvFile({ name: 'a.csv', size: 10 * 1024 * 1024 + 1 }).reason, 'FILE_TOO_LARGE');
});

test('headings are read from the first line only, with quotes and a leading byte-order mark', () => {
  assert.deepEqual(headingsOf('﻿SKU,"Variant, code",Qty\r\nA,B,1\r\n'), ['SKU', 'Variant, code', 'Qty']);
  assert.deepEqual(headingsOf('a,,b\n1,2,3'), ['a', 'b']);
  assert.deepEqual(headingsOf(''), []);
});

test('the first guess matches common headings and never uses one heading twice', () => {
  assert.deepEqual(guessMapping(['SKU', 'Variant_Code', 'Qty']), { sku: 'SKU', variantCode: 'Variant_Code', quantity: 'Qty' });
  assert.deepEqual(guessMapping(['product', 'note']), { sku: 'product' });
});

test('the check request needs sku and quantity, optional variant code, and no column twice', () => {
  assert.deepEqual(buildValidateRequest({ sku: 'SKU', quantity: 'Qty', variantCode: '' }).body, {
    mapping: { sku: 'SKU', quantity: 'Qty' },
    dryRun: true,
  });
  assert.deepEqual(buildValidateRequest({ sku: '', quantity: '' }).problems, ['sku_REQUIRED', 'quantity_REQUIRED']);
  assert.deepEqual(buildValidateRequest({ sku: 'A', quantity: 'A' }).problems, ['quantity_REUSED']);
});

test('posting needs a checked job with rows that passed, the token and the confirmation', () => {
  const job = { status: 'VALIDATED', validRows: 2, validationToken: 'x'.repeat(20) };
  assert.equal(canPost(job, true), true);
  assert.equal(canPost(job, false), false);
  assert.equal(canPost({ ...job, validRows: 0 }, true), false);
  assert.equal(canPost({ ...job, status: 'COMMITTED' }, true), false);
  assert.equal(canPost({ status: 'VALIDATED', validRows: 2 }, true), false);
});

test('failures map to a message', () => {
  assert.equal(importFailure(0), 'network');
  assert.equal(importFailure(403, 'STEP_UP_CANCELLED'), 'cancelled');
  assert.equal(importFailure(403, 'FORBIDDEN'), 'denied');
  assert.equal(importFailure(409, 'LOCATION_NOT_VALIDATED'), 'location');
  assert.equal(importFailure(409, 'VALIDATION_TOKEN_INVALID'), 'token');
  assert.equal(importFailure(409, 'SOMETHING'), 'conflict');
  assert.equal(importFailure(422, 'IMPORT_TYPE_NOT_AVAILABLE'), 'type');
  assert.equal(importFailure(500), 'failed');
});

test('a refused file or upload is explained in words about a CSV file, not a picture', () => {
  assert.equal(fileProblemKey({ reason: 'EXTENSION_MISMATCH' }), 'im_msg_ext');
  assert.equal(fileProblemKey({ reason: 'FILE_TOO_LARGE' }), 'im_msg_big');
  assert.equal(fileProblemKey({ reason: 'NOT_A_VALID_FILE' }), 'im_msg_notcsv');
  assert.equal(fileProblemKey({ status: 0 }), 'im_msg_network');
  assert.equal(fileProblemKey({ status: 403 }), 'im_msg_denied');
  assert.equal(fileProblemKey({ status: 500 }), 'im_msg_uploadfailed');
});

test('a price file has its own columns, template and required fields', () => {
  const { fields, template } = IMPORT_KINDS.PRICES;
  const headings = headingsOf(template);
  assert.equal(headings.length, fields.length);
  const guess = guessMapping(headings, fields);
  assert.equal(Object.keys(guess).length, fields.length);
  assert.deepEqual(buildValidateRequest(guess, fields).body.mapping, guess);
  assert.deepEqual(buildValidateRequest({ sku: 'sku' }, fields).problems, ['customerType_REQUIRED', 'pinCode_REQUIRED', 'price_REQUIRED']);
});

test('the opening balance file has its own columns, template and required fields (D-0286)', () => {
  const { fields, template } = IMPORT_KINDS.LEDGER_OPENING;
  const headings = headingsOf(template);
  assert.equal(headings.length, fields.length);
  const guess = guessMapping(headings, fields);
  assert.equal(Object.keys(guess).length, fields.length);
  assert.deepEqual(buildValidateRequest(guess, fields).body.mapping, guess);
  assert.deepEqual(buildValidateRequest({}, fields).problems, [
    'email_REQUIRED',
    'pinCode_REQUIRED',
    'amount_REQUIRED',
    'balanceType_REQUIRED',
    'asOfDate_REQUIRED',
  ]);
  for (const lang of ['en', 'hi']) {
    for (const f of fields) assert.ok(messages[lang][`im_field_${f.id}`], f.id);
    for (const key of ['im_kind_LEDGER_OPENING', 'im_intro_ledger_opening', 'im_confirm_ledger_opening', 'im_msg_posted_ledger_opening'])
      assert.ok(messages[lang][key], key);
  }
});

test('the supplier opening balance file has its own columns, template and words (D-0298)', () => {
  const { fields, template } = IMPORT_KINDS.SUPPLIER_OPENING;
  const guess = guessMapping(headingsOf(template), fields);
  assert.equal(Object.keys(guess).length, fields.length);
  assert.deepEqual(buildValidateRequest(guess, fields).body.mapping, guess);
  for (const lang of ['en', 'hi']) {
    for (const f of fields) assert.ok(messages[lang][`im_field_${f.id}`], f.id);
    for (const k of ['im_intro', 'im_confirm', 'im_msg_posted', 'im_rejected_note']) assert.ok(messages[lang][`${k}_supplier_opening`], k);
    assert.ok(messages[lang].im_kind_SUPPLIER_OPENING);
  }
});
