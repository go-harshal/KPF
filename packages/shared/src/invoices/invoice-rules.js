// GST invoice rules (PRD 10.6, 10.7; CGST Rule 46). Pure functions. What is applicable and how it is laid out must be confirmed by the
// business's accountant before the first real invoice (D-0335).
export const PROFILE_TEXT_LIMITS = Object.freeze({
  legalName: 120,
  address: 300,
  stateName: 60,
  signatoryName: 80,
  terms: 1000,
  paymentText: 500,
  phone: 20,
  email: 120,
});
const REQUIRED = ['legalName', 'address', 'stateName', 'stateCode', 'numberPrefix'];
const HINDI = ['legalName', 'address', 'stateName', 'terms', 'paymentText'];
const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

const text = (v) => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim() : '');
// Control characters other than the line break never belong in a legal document.
const CONTROL = /[^\P{Cc}\n]/u;

/**
 * The company details the Super Admin types. Returns the cleaned value or throws a short reason code. Invoices may be switched on only
 * when everything required is there; nothing is filled in by the application.
 */
export function cleanInvoiceProfile(value) {
  const allowed = [...Object.keys(PROFILE_TEXT_LIMITS), 'stateCode', 'gstin', 'numberPrefix', 'enabled', 'hi'];
  if (!value || typeof value !== 'object' || Object.keys(value).some((k) => !allowed.includes(k))) throw 'FIELDS_NOT_ALLOWED';
  if (typeof value.enabled !== 'boolean') throw 'FIELDS_NOT_ALLOWED';
  const out = { enabled: value.enabled };
  for (const [key, max] of Object.entries(PROFILE_TEXT_LIMITS)) {
    const t = text(value[key]);
    if (t.length > max || CONTROL.test(t)) throw 'TEXT_NOT_VALID';
    out[key] = t;
  }
  out.stateCode = text(value.stateCode);
  if (out.stateCode && !/^(0[1-9]|[1-9][0-9])$/.test(out.stateCode)) throw 'STATE_CODE_NOT_VALID';
  out.gstin = text(value.gstin).toUpperCase();
  if (out.gstin && !GSTIN.test(out.gstin)) throw 'GSTIN_NOT_VALID';
  if (out.gstin && out.stateCode && out.gstin.slice(0, 2) !== out.stateCode) throw 'GSTIN_STATE_MISMATCH';
  out.numberPrefix = text(value.numberPrefix).toUpperCase();
  // Rule 46(b): at most 16 characters. prefix(3) + /26-27/ (7) + 6 digits = 16.
  if (out.numberPrefix && !/^[A-Z0-9]{1,3}$/.test(out.numberPrefix)) throw 'PREFIX_NOT_VALID';
  const hi = value.hi ?? {};
  if (typeof hi !== 'object' || Object.keys(hi).some((k) => !HINDI.includes(k))) throw 'FIELDS_NOT_ALLOWED';
  out.hi = {};
  for (const key of HINDI) {
    const t = text(hi[key]);
    if (t.length > PROFILE_TEXT_LIMITS[key] || CONTROL.test(t)) throw 'TEXT_NOT_VALID';
    if (t) out.hi[key] = t;
  }
  if (out.enabled && REQUIRED.some((k) => !out[k])) throw 'DETAILS_MISSING';
  return out;
}

/** The Indian financial year (April to March) of an instant, in Indian time: "26-27". */
export function financialYear(at) {
  const ist = new Date(at.getTime() + 330 * 60 * 1000);
  const start = ist.getUTCMonth() >= 3 ? ist.getUTCFullYear() : ist.getUTCFullYear() - 1;
  const two = (y) => String(y % 100).padStart(2, '0');
  return `${two(start)}-${two(start + 1)}`;
}

export function invoiceNumberOf(prefix, fy, sequence) {
  if (!Number.isInteger(sequence) || sequence < 1 || sequence > 999999) throw new RangeError('invoice sequence out of range');
  return `${prefix}/${fy}/${String(sequence).padStart(6, '0')}`;
}

/**
 * The buyer's State and, when it is the supplier's own State, its code (CGST Rule 46(e), (f)). Only the code the Super Admin typed for
 * the company is ever printed: no table of other States' codes is assumed.
 */
export function recipientState(stateName, supplier) {
  const name = text(stateName);
  if (!name) return {};
  const same = (v) => text(v).replace(/\s+/g, ' ').toLowerCase();
  const own = same(name) === same(supplier?.stateName) || (supplier?.hi?.stateName && same(name) === same(supplier.hi.stateName));
  return { stateName: name, ...(own && supplier.stateCode ? { stateCode: supplier.stateCode } : {}) };
}

/**
 * The lines and totals of an invoice from the order's frozen lines. Prices include GST, so taxable value = what was charged minus the
 * GST inside it. Goods are handed over at the farm, so the supply is within the supplier's state: CGST + SGST (D-0335). An odd paisa
 * goes to SGST so the two always add up to the GST inside the price.
 */
export function invoiceLines(orderLines) {
  return orderLines.map((l) => {
    const value = Number(l.lineTotalPaise);
    const discount = Number(l.discountPaise ?? 0);
    const total = value - discount;
    const tax = Number(l.gstIncludedPaise ?? 0);
    const cgst = Math.floor(tax / 2);
    return {
      name: l.productName,
      variantName: l.variantName ?? null,
      hsn: l.taxCode ?? null,
      quantity: l.quantity,
      unitCode: l.unitCode,
      unitPricePaise: Number(l.unitPricePaise),
      valuePaise: value,
      discountPaise: discount,
      taxablePaise: total - tax,
      gstRateBps: l.gstRateBps ?? 0,
      cgstPaise: cgst,
      sgstPaise: tax - cgst,
      totalPaise: total,
    };
  });
}

export function invoiceTotals(lines) {
  const sum = (key) => lines.reduce((n, l) => n + l[key], 0);
  return {
    subtotalPaise: sum('valuePaise'),
    discountPaise: sum('discountPaise'),
    taxablePaise: sum('taxablePaise'),
    cgstPaise: sum('cgstPaise'),
    sgstPaise: sum('sgstPaise'),
    gstIncludedPaise: sum('cgstPaise') + sum('sgstPaise'),
    totalPaise: sum('totalPaise'),
  };
}

/** Why this invoice cannot be made yet (empty = it can), and what the document is called. */
export function invoiceReadiness(profile, lines) {
  const problems = [];
  if (!profile?.enabled || REQUIRED.some((k) => !profile[k])) return { problems: ['COMPANY_DETAILS_MISSING'], kind: null };
  const taxed = lines.some((l) => l.gstRateBps > 0);
  // A business without a GSTIN cannot charge GST; a registered one must show each product's HSN.
  if (!profile.gstin && taxed) problems.push('GSTIN_MISSING');
  if (profile.gstin && lines.some((l) => !l.hsn)) problems.push('HSN_MISSING');
  const kind = !profile.gstin ? 'INVOICE' : taxed ? 'TAX_INVOICE' : 'BILL_OF_SUPPLY';
  return { problems, kind };
}

// ---- credit notes (CGST section 34, Rule 53(1A); D-0353). Whether a refund calls for one is the accountant's judgement. ----

export function creditNoteNumberOf(prefix, fy, sequence) {
  if (!Number.isInteger(sequence) || sequence < 1 || sequence > 99999) throw new RangeError('credit note sequence out of range');
  // "C" keeps the series apart from the invoices and the number within 16 characters.
  return `${prefix}/${fy}/C${String(sequence).padStart(5, '0')}`;
}

const SPLIT = ['totalPaise', 'cgstPaise', 'sgstPaise'];

/**
 * How `amountPaise` of money returned is spread over the lines of an invoice, given the credit notes already issued against it. A
 * return does not name goods (there are no returns), so it is spread in proportion to what is left of each line, and the tax follows
 * the line's own. The note that uses up what is left takes exactly the rest, so the notes of a fully returned invoice add up to it to
 * the paisa. Throws 'AMOUNT_NOT_COVERED' when more is asked than is left.
 */
export function creditNoteLines(invoice, earlier, amountPaise) {
  const used = invoice.lines.map((_, i) =>
    Object.fromEntries(SPLIT.map((k) => [k, earlier.reduce((n, note) => n + Number(note.lines[i]?.[k] ?? 0), 0)])),
  );
  const left = invoice.lines.map((l, i) => Object.fromEntries(SPLIT.map((k) => [k, l[k] - used[i][k]])));
  const open = left.reduce((n, l) => n + l.totalPaise, 0);
  if (!Number.isInteger(amountPaise) || amountPaise < 1 || amountPaise > open) throw 'AMOUNT_NOT_COVERED';
  // BigInt: two amounts in paise multiplied together can pass the largest exact number.
  const exact = left.map((l) => BigInt(amountPaise) * BigInt(l.totalPaise));
  const share = exact.map((v) => Number(v / BigInt(open)));
  const order = exact.map((v, i) => [v % BigInt(open), i]).sort((a, b) => (a[0] === b[0] ? a[1] - b[1] : a[0] > b[0] ? -1 : 1));
  let rest = amountPaise - share.reduce((n, v) => n + v, 0);
  for (const [, i] of order) {
    if (rest === 0) break;
    share[i] += 1;
    rest -= 1;
  }
  return invoice.lines.map((l, i) => {
    const part = (key) => {
      if (amountPaise === open) return left[i][key];
      return l.totalPaise ? Math.min(left[i][key], Number((BigInt(share[i]) * BigInt(l[key])) / BigInt(l.totalPaise))) : 0;
    };
    const cgstPaise = part('cgstPaise');
    const sgstPaise = part('sgstPaise');
    return {
      name: l.name,
      variantName: l.variantName ?? null,
      hsn: l.hsn ?? null,
      gstRateBps: l.gstRateBps,
      taxablePaise: share[i] - cgstPaise - sgstPaise,
      cgstPaise,
      sgstPaise,
      totalPaise: share[i],
    };
  });
}

export function creditNoteTotals(lines) {
  const sum = (key) => lines.reduce((n, l) => n + l[key], 0);
  return {
    taxablePaise: sum('taxablePaise'),
    cgstPaise: sum('cgstPaise'),
    sgstPaise: sum('sgstPaise'),
    gstIncludedPaise: sum('cgstPaise') + sum('sgstPaise'),
    totalPaise: sum('totalPaise'),
  };
}
