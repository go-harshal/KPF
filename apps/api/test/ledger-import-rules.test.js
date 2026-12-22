import test from 'node:test';
import assert from 'node:assert/strict';
import { checkLedgerRow, readLedgerRow } from '../src/imports/ledger-import-rules.js';

const now = new Date('2026-12-21T20:00:00Z'); // already 22 December in India
const row = (over = {}) => ({
  ...readLedgerRow(['A@B.in', '455001', '10.5', 'due', '2026-12-22', ''], {
    email: 0,
    pinCode: 1,
    amount: 2,
    balanceType: 3,
    asOfDate: 4,
    note: 5,
  }),
  ...over,
});

test('a row is read in plain words: DUE is what the customer owes, ADVANCE what is held for them (D-0286)', () => {
  assert.deepEqual(checkLedgerRow(row(), now), { ok: true, value: { paise: 1050, side: 'DEBIT' } });
  assert.deepEqual(checkLedgerRow(row({ balanceType: 'ADVANCE', amount: '0' }), now), { ok: true, value: { paise: 0, side: 'CREDIT' } });
  assert.equal(row().email, 'a@b.in');
  assert.equal(row().addressLabel, '');
});

test('nothing doubtful is guessed (D-0286)', () => {
  const code = (over) => checkLedgerRow(row(over), now).code;
  assert.equal(code({ email: 'nobody' }), 'EMAIL_NOT_VALID');
  assert.equal(code({ pinCode: '45500' }), 'PIN_CODE_NOT_VALID');
  assert.equal(code({ amount: '-5' }), 'AMOUNT_NOT_VALID');
  assert.equal(code({ amount: '' }), 'AMOUNT_NOT_VALID');
  assert.equal(code({ balanceType: 'CONSTRUCTOR' }), 'BALANCE_TYPE_NOT_VALID');
  assert.equal(code({ asOfDate: '22-12-2026' }), 'DATE_NOT_VALID');
  assert.equal(code({ asOfDate: '2026-12-23' }), 'DATE_IN_THE_FUTURE');
  assert.equal(code({ note: 'ab' }), 'REASON_LENGTH');
});
