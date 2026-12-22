// Supplier historical opening balance import rules (PRD 19.1; D-0298), pure: the columns and what one row says. No database, no file.
// One row is one supplier's opening balance. Suppliers are names on a statement only: Release 1 has no supplier master (PRD 19.1).
import { paiseOf } from './price-import-rules.js';

export const SUPPLIER_FIELDS = Object.freeze(['supplier', 'amount', 'balanceType', 'asOfDate', 'note']);
export const SUPPLIER_REQUIRED_FIELDS = Object.freeze(['supplier', 'amount', 'balanceType', 'asOfDate']);
// Words a person writes: OWED is what the farm still owes the supplier, ADVANCE is money the supplier holds for the farm.
// On a supplier statement a credit is what we owe (book-service.js).
const SIDE_OF = Object.freeze({ OWED: 'CREDIT', ADVANCE: 'DEBIT' });
const IST_OFFSET_MS = 330 * 60 * 1000;

export function readSupplierRow(cells, columns) {
  const at = (f) => (f in columns ? (cells[columns[f]] ?? '').trim() : '');
  return {
    supplier: at('supplier').replace(/\s+/g, ' '),
    amount: at('amount'),
    balanceType: at('balanceType').toUpperCase(),
    asOfDate: at('asOfDate'),
    note: at('note'),
  };
}

/** The checks a row can fail on its own. Returns { ok:true, value:{ paise, side } } or { ok:false, field, code }. */
export function checkSupplierRow(row, now) {
  const bad = (field, code) => ({ ok: false, field, code });
  if (row.supplier.length < 2 || row.supplier.length > 80) return bad('supplier', 'NAME_LENGTH');
  const paise = paiseOf(row.amount);
  if (paise === null) return bad('amount', 'AMOUNT_NOT_VALID');
  if (!Object.hasOwn(SIDE_OF, row.balanceType)) return bad('balanceType', 'BALANCE_TYPE_NOT_VALID');
  const day = row.asOfDate;
  const at = /^\d{4}-\d{2}-\d{2}$/.test(day) ? new Date(`${day}T00:00:00+05:30`) : null;
  // the round trip refuses days that do not exist (31 February)
  if (!at || Number.isNaN(at.getTime()) || new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10) !== day)
    return bad('asOfDate', 'DATE_NOT_VALID');
  if (day > new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10)) return bad('asOfDate', 'DATE_IN_THE_FUTURE');
  if (row.note !== '' && (row.note.length < 3 || row.note.length > 500)) return bad('note', 'REASON_LENGTH');
  return { ok: true, value: { paise, side: SIDE_OF[row.balanceType] } };
}
