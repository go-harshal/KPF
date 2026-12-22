import test from 'node:test';
import assert from 'node:assert/strict';
import { bookBalance, bookEntryBody, bookFailure, newStatementBody, sideChoices } from '../lib/book-rules.js';
import { messages } from '../lib/i18n.js';

test('the words for the two directions and the balance follow the kind of statement, in both languages', () => {
  for (const lang of ['en', 'hi']) {
    for (const kind of ['CASH', 'BANK', 'EXPENSE', 'SUPPLIER']) {
      for (const [, key] of sideChoices(kind)) assert.ok(messages[lang][key], `${lang} ${key}`);
      for (const paise of [0, 100, -100]) assert.ok(bookBalance(messages[lang], kind, paise, lang).length > 0);
    }
  }
  const t = messages.en;
  assert.equal(bookBalance(t, 'CASH', 150000, 'en'), '₹1,500.00 held');
  assert.equal(bookBalance(t, 'EXPENSE', 150000, 'en'), '₹1,500.00 spent');
  assert.equal(bookBalance(t, 'SUPPLIER', -70000, 'en'), '₹700.00 still owed');
  assert.equal(bookBalance(t, 'BANK', 0, 'en'), 'Nothing');
  assert.deepEqual(sideChoices('SUPPLIER')[0], ['CREDIT', 'bk_supplier_CREDIT']);
  assert.deepEqual(sideChoices('CASH')[0], ['DEBIT', 'bk_money_DEBIT']);
});

test('a new statement needs a kind that can be added and a name', () => {
  assert.deepEqual(newStatementBody({ kind: 'BANK', name: '  Current   account ' }), { body: { kind: 'BANK', name: 'Current account' } });
  assert.deepEqual(newStatementBody({ kind: 'CASH', name: 'Till' }), { problem: 'kind' });
  assert.deepEqual(newStatementBody({ kind: 'SUPPLIER', name: 'x' }), { problem: 'name' });
});

test('an entry is checked before it is sent; only an opening balance may be zero', () => {
  const typed = { entryType: 'ENTRY', amount: '1500.50', side: 'DEBIT', date: '2026-05-01', note: ' feed ' };
  assert.deepEqual(bookEntryBody(typed).body, {
    entryType: 'ENTRY',
    side: 'DEBIT',
    amountPaise: 150050,
    effectiveDate: '2026-05-01',
    note: 'feed',
  });
  assert.deepEqual(bookEntryBody({ ...typed, amount: '0' }), { problem: 'amount' });
  assert.equal(bookEntryBody({ ...typed, amount: '0', entryType: 'OPENING_BALANCE' }).body.amountPaise, 0);
  assert.deepEqual(bookEntryBody({ ...typed, date: '' }), { problem: 'date' });
  assert.deepEqual(bookEntryBody({ ...typed, note: 'x' }), { problem: 'note' });
  assert.equal(bookFailure({ code: 'STATEMENT_EXISTS', status: 409 }), 'exists');
  assert.equal(bookFailure({ status: 403 }), 'denied');
});
