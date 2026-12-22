// The statements screen (A19; D-0285): the pure parts. A positive balance is what the customer owes; a negative one is an advance.
import { rupeesToPaise } from './price-form.js';
import { formatPaise } from './format.js';

const trim = (v) => String(v ?? '').trim();

/** "₹150.00 due", "₹50.00 advance" or "Nothing due". */
export function balanceText(t, paise, lang) {
  if (!Number.isInteger(paise)) return '-';
  if (paise === 0) return t.led_nil;
  const amount = formatPaise(Math.abs(paise), lang);
  return (paise > 0 ? t.led_due : t.led_advance).replace('{amount}', amount);
}

/** The running balance after each entry, starting from the balance before the first one shown. */
export function withBalance(statement) {
  let balance = statement.openingBalancePaise;
  return statement.entries.map((e) => {
    balance += e.side === 'DEBIT' ? e.amountPaise : -e.amountPaise;
    return { ...e, balancePaise: balance };
  });
}

/** Older entries, fetched with the cursor, go in front of the ones already shown. */
export const withOlder = (shown, older) => ({
  ...shown,
  entries: [...older.entries, ...shown.entries],
  openingBalancePaise: older.openingBalancePaise,
  debitTotalPaise: older.debitTotalPaise + shown.debitTotalPaise,
  creditTotalPaise: older.creditTotalPaise + shown.creditTotalPaise,
  nextCursor: older.nextCursor,
});

/**
 * The typed opening balance or correction -> the request body, or { problem }. An opening balance may be zero and needs its date;
 * a correction must be more than zero.
 */
export function entryBody(kind, accountId, typed) {
  const amount = rupeesToPaise(typed.amount);
  const opening = kind === 'opening';
  if (!amount.ok || amount.value === undefined || (!opening && amount.value < 1)) return { problem: 'amount' };
  if (!['DEBIT', 'CREDIT'].includes(typed.side)) return { problem: 'side' };
  if (opening && !/^\d{4}-\d{2}-\d{2}$/.test(trim(typed.date))) return { problem: 'date' };
  const reason = trim(typed.reason);
  if (reason.length < 5 || reason.length > 500) return { problem: 'reason' };
  return {
    body: { accountId, amountPaise: amount.value, side: typed.side, reason, ...(opening ? { effectiveDate: trim(typed.date) } : {}) },
  };
}

/** Why the API refused, as the name of a sentence. */
export function ledgerFailure(res) {
  if (res.code === 'OPENING_BALANCE_EXISTS') return 'exists';
  if (res.code === 'STEP_UP_CANCELLED') return 'cancelled';
  if (res.status === 403) return 'denied';
  if (res.status === 422) return res.errors?.[0]?.path === 'effectiveDate' ? 'date' : 'invalid';
  return 'down';
}
