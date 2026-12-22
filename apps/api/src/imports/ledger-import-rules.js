// Customer opening balance import rules (D-0286), pure: the columns and what one row says. No database, no file.
// One row is the opening balance of one delivery address. No amount or date is ever assumed: every value comes from the file.
import { paiseOf } from './price-import-rules.js';

export const LEDGER_FIELDS = Object.freeze(['email', 'pinCode', 'addressLabel', 'amount', 'balanceType', 'asOfDate', 'note']);
export const LEDGER_REQUIRED_FIELDS = Object.freeze(['email', 'pinCode', 'amount', 'balanceType', 'asOfDate']);
// Words a person writes, not accounting words: DUE is what the customer owes, ADVANCE is what the farm holds for them.
const SIDE_OF = Object.freeze({ DUE: 'DEBIT', ADVANCE: 'CREDIT' });
const IST_OFFSET_MS = 330 * 60 * 1000;

export function readLedgerRow(cells, columns) {
  const at = (f) => (f in columns ? (cells[columns[f]] ?? '').trim() : '');
  return {
    email: at('email').toLowerCase(),
    pinCode: at('pinCode'),
    addressLabel: at('addressLabel'),
    amount: at('amount'),
    balanceType: at('balanceType').toUpperCase(),
    asOfDate: at('asOfDate'),
    note: at('note'),
  };
}

/** The checks a row can fail on its own. Returns { ok:true, value:{ paise, side } } or { ok:false, field, code }. */
export function checkLedgerRow(row, now) {
  const bad = (field, code) => ({ ok: false, field, code });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email) || row.email.length > 254) return bad('email', 'EMAIL_NOT_VALID');
  if (!/^[1-9]\d{5}$/.test(row.pinCode)) return bad('pinCode', 'PIN_CODE_NOT_VALID');
  const paise = paiseOf(row.amount);
  if (paise === null) return bad('amount', 'AMOUNT_NOT_VALID');
  if (!Object.hasOwn(SIDE_OF, row.balanceType)) return bad('balanceType', 'BALANCE_TYPE_NOT_VALID');
  const day = row.asOfDate;
  const at = /^\d{4}-\d{2}-\d{2}$/.test(day) ? new Date(`${day}T00:00:00+05:30`) : null;
  // the round trip refuses days that do not exist (31 February)
  if (!at || Number.isNaN(at.getTime()) || new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10) !== day)
    return bad('asOfDate', 'DATE_NOT_VALID');
  if (day > new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10)) return bad('asOfDate', 'DATE_IN_THE_FUTURE');
  if (row.note !== '' && (row.note.length < 5 || row.note.length > 500)) return bad('note', 'REASON_LENGTH');
  return { ok: true, value: { paise, side: SIDE_OF[row.balanceType] } };
}
