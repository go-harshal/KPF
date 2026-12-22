import test from 'node:test';
import assert from 'node:assert/strict';
import { balanceText, entryBody, ledgerFailure, withBalance, withOlder } from '../lib/ledger-rules.js';
import { messages } from '../lib/i18n.js';

test('a balance reads as due, advance or nothing, in both languages', () => {
  for (const lang of ['en', 'hi']) {
    const t = messages[lang];
    assert.equal(balanceText(t, 0, lang), t.led_nil);
    assert.match(balanceText(t, 15000, lang), /150/);
    assert.notEqual(balanceText(t, 15000, lang), balanceText(t, -15000, lang));
    assert.equal(balanceText(t, undefined, lang), '-');
  }
});

const entry = (side, amountPaise, id) => ({ id, side, amountPaise });

test('the running balance starts from the balance before the first entry shown, and older entries join in front', () => {
  const shown = {
    openingBalancePaise: 100,
    closingBalancePaise: 70,
    debitTotalPaise: 0,
    creditTotalPaise: 30,
    nextCursor: 'x',
    entries: [entry('CREDIT', 30, 'b')],
  };
  assert.deepEqual(
    withBalance(shown).map((e) => e.balancePaise),
    [70],
  );
  const older = { openingBalancePaise: 0, debitTotalPaise: 100, creditTotalPaise: 0, entries: [entry('DEBIT', 100, 'a')] };
  const all = withOlder(shown, older);
  assert.deepEqual(
    withBalance(all).map((e) => [e.id, e.balancePaise]),
    [
      ['a', 100],
      ['b', 70],
    ],
  );
  assert.deepEqual([all.debitTotalPaise, all.creditTotalPaise, all.closingBalancePaise, all.nextCursor], [100, 30, 70, undefined]);
});

test('the typed entry becomes paise; an opening balance may be zero and needs a date, a correction may not be zero', () => {
  const typed = { amount: '1500.5', side: 'DEBIT', date: '2026-04-01', reason: 'from the old book' };
  assert.deepEqual(entryBody('opening', 'a1', typed).body, {
    accountId: 'a1',
    amountPaise: 150050,
    side: 'DEBIT',
    reason: 'from the old book',
    effectiveDate: '2026-04-01',
  });
  assert.equal(entryBody('adjust', 'a1', typed).body.effectiveDate, undefined);
  assert.equal(entryBody('opening', 'a1', { ...typed, amount: '0' }).body.amountPaise, 0);
  assert.equal(entryBody('adjust', 'a1', { ...typed, amount: '0' }).problem, 'amount');
  assert.equal(entryBody('adjust', 'a1', { ...typed, amount: '' }).problem, 'amount');
  assert.equal(entryBody('adjust', 'a1', { ...typed, side: 'BOTH' }).problem, 'side');
  assert.equal(entryBody('opening', 'a1', { ...typed, date: '' }).problem, 'date');
  assert.equal(entryBody('adjust', 'a1', { ...typed, reason: 'no' }).problem, 'reason');
});

test('every refusal and every entry type has a sentence in both languages', () => {
  assert.equal(ledgerFailure({ status: 409, code: 'OPENING_BALANCE_EXISTS' }), 'exists');
  assert.equal(ledgerFailure({ status: 403 }), 'denied');
  assert.equal(ledgerFailure({ status: 422, errors: [{ path: 'effectiveDate' }] }), 'date');
  assert.equal(ledgerFailure({ status: 0 }), 'down');
  const names = [
    'exists',
    'cancelled',
    'denied',
    'date',
    'invalid',
    'down',
    'saved',
    'preparing',
    'downloaded',
    'amount',
    'side',
    'reason',
    'exportFailed',
  ];
  for (const lang of ['en', 'hi']) {
    for (const n of names) assert.ok(messages[lang][`led_msg_${n}`], `${lang} ${n}`);
    for (const type of ['OPENING_BALANCE', 'SALE', 'PAYMENT_CASH', 'PAYMENT_ONLINE', 'ADJUSTMENT'])
      assert.ok(messages[lang][`led_type_${type}`], `${lang} ${type}`);
  }
});
