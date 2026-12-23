// Cash, bank, expense, supplier and Razorpay statements (D-0290, D-0345): the pure parts. The balance is debits less credits, and what that means
// depends on the kind of statement.
import { formatPaise } from './format.js';
import { rupeesToPaise } from './price-form.js';

export const NEW_KINDS = Object.freeze(['BANK', 'EXPENSE', 'SUPPLIER']);
const family = (kind) => (['CASH', 'BANK', 'GATEWAY'].includes(kind) ? 'money' : kind === 'EXPENSE' ? 'expense' : 'supplier');
const trim = (v) => String(v ?? '').trim();

/** There is one cash and one Razorpay statement: they go by the kind's name, not a typed one. */
export const isFixed = (kind) => kind === 'CASH' || kind === 'GATEWAY';

/** The text keys for the two directions of an entry on this kind of statement: [value, key]. */
export function sideChoices(kind) {
  const f = family(kind);
  const debit = ['DEBIT', `bk_${f}_DEBIT`];
  const credit = ['CREDIT', `bk_${f}_CREDIT`];
  return f === 'supplier' ? [credit, debit] : [debit, credit];
}

/** "₹150.00 held", "₹150.00 spent", "₹150.00 still owed" and so on. */
export function bookBalance(t, kind, paise, lang) {
  if (!Number.isInteger(paise)) return '-';
  if (paise === 0) return t.bk_nil;
  const key = `bk_${family(kind)}_${paise > 0 ? 'plus' : 'minus'}`;
  return t[key].replace('{amount}', formatPaise(Math.abs(paise), lang));
}

export function newStatementBody(typed) {
  const name = trim(typed.name).replace(/\s+/g, ' ');
  if (!NEW_KINDS.includes(typed.kind)) return { problem: 'kind' };
  if (name.length < 2 || name.length > 80) return { problem: 'name' };
  return { body: { kind: typed.kind, name } };
}

/** The typed entry -> the request body, or { problem }. An opening balance may be zero; any other entry must be more. */
export function bookEntryBody(typed) {
  const opening = typed.entryType === 'OPENING_BALANCE';
  const amount = rupeesToPaise(typed.amount);
  if (!amount.ok || amount.value === undefined || (!opening && amount.value < 1)) return { problem: 'amount' };
  if (!['DEBIT', 'CREDIT'].includes(typed.side)) return { problem: 'side' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trim(typed.date))) return { problem: 'date' };
  const note = trim(typed.note);
  if (note.length < 3 || note.length > 500) return { problem: 'note' };
  return {
    body: { entryType: typed.entryType, side: typed.side, amountPaise: amount.value, effectiveDate: trim(typed.date), note },
  };
}

/** Why the API refused, as the name of a sentence. */
export function bookFailure(res) {
  if (res.code === 'STATEMENT_EXISTS') return 'exists';
  if (res.code === 'OPENING_BALANCE_EXISTS') return 'openingExists';
  if (res.code === 'STEP_UP_CANCELLED') return 'cancelled';
  if (res.status === 403) return 'denied';
  if (res.status === 422) return res.errors?.[0]?.path === 'effectiveDate' ? 'date' : 'invalid';
  return 'down';
}
