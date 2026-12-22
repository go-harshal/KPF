// Data centre, imports (A24, D-0186, D-0254): the pure parts. Opening stock and prices can be imported; the server decides every row.
import { XLSX_MAX_BYTES, XlsxError, xlsxToCsv } from './xlsx-read.js';

export const IMPORT_MAX_BYTES = 10 * 1024 * 1024;
export const IMPORT_FIELDS = Object.freeze([
  { id: 'sku', required: true },
  { id: 'variantCode', required: false },
  { id: 'quantity', required: true },
]);
const PRICE_FIELDS = Object.freeze([
  { id: 'sku', required: true },
  { id: 'variantCode', required: false },
  { id: 'customerType', required: true },
  { id: 'pinCode', required: true },
  { id: 'pricingClass', required: false },
  { id: 'price', required: true },
  { id: 'minQuantity', required: false },
  { id: 'maxQuantity', required: false },
  { id: 'effectiveFrom', required: false },
]);
const PRODUCT_FIELDS = Object.freeze(
  [
    ['sku', true],
    ['nameEn', true],
    ['nameHi', true],
    ['categoryCode', true],
    ['unitCode', true],
    ['visibility', false],
    ['customerTypes', false],
    ['pinCodes', false],
    ['taxCode', false],
    ['gstPercent', false],
    ['descriptionEn', false],
    ['descriptionHi', false],
  ].map(([id, required]) => Object.freeze({ id, required })),
);
const LEDGER_FIELDS = Object.freeze(
  [
    ['email', true],
    ['pinCode', true],
    ['addressLabel', false],
    ['amount', true],
    ['balanceType', true],
    ['asOfDate', true],
    ['note', false],
  ].map(([id, required]) => Object.freeze({ id, required })),
);
const SUPPLIER_FIELDS = Object.freeze(
  [
    ['supplier', true],
    ['amount', true],
    ['balanceType', true],
    ['asOfDate', true],
    ['note', false],
  ].map(([id, required]) => Object.freeze({ id, required })),
);
const CUSTOMER_FIELDS = Object.freeze(
  [
    ['fullName', true],
    ['mobile', true],
    ['email', true],
    ['businessName', true],
    ['customerTypes', true],
    ['addressLine1', true],
    ['addressLine2', false],
    ['landmark', false],
    ['pinCode', true],
    ['alternateMobile', false],
    ['gstin', false],
  ].map(([id, required]) => Object.freeze({ id, required })),
);
// The templates have the headings only. No sample rows: nothing here may be taken for real stock or a real price.
export const TEMPLATE_HEADINGS = Object.freeze(['sku', 'variant_code', 'quantity']);
export const TEMPLATE_CSV = `${TEMPLATE_HEADINGS.join(',')}\r\n`;
export const TEMPLATE_FILE_NAME = 'opening-stock-template.csv';
export const IMPORT_KINDS = Object.freeze({
  OPENING_STOCK: { fields: IMPORT_FIELDS, template: TEMPLATE_CSV, fileName: TEMPLATE_FILE_NAME },
  CUSTOMERS: {
    fields: CUSTOMER_FIELDS,
    template:
      'full_name,mobile,email,business_name,customer_types,address_line1,address_line2,landmark,pin_code,alternate_mobile,gstin\r\n',
    fileName: 'customer-template.csv',
  },
  PRICES: {
    fields: PRICE_FIELDS,
    template: 'sku,variant_code,customer_type,pin_code,pricing_class,price,min_quantity,max_quantity,effective_from\r\n',
    fileName: 'price-template.csv',
  },
  PRODUCTS: {
    fields: PRODUCT_FIELDS,
    template:
      'sku,name_en,name_hi,category_code,unit_code,visibility,customer_types,pin_codes,tax_code,gst_percent,description_en,description_hi\r\n',
    fileName: 'product-template.csv',
  },
  LEDGER_OPENING: {
    fields: LEDGER_FIELDS,
    template: 'email,pin_code,address_label,amount,balance_type,as_of_date,note\r\n',
    fileName: 'opening-balance-template.csv',
  },
  SUPPLIER_OPENING: {
    fields: SUPPLIER_FIELDS,
    template: 'supplier,amount,balance_type,as_of_date,note\r\n',
    fileName: 'supplier-balance-template.csv',
  },
});

const GUESS = {
  sku: ['sku', 'product_code', 'product', 'code'],
  variantCode: ['variant_code', 'variantcode', 'variant'],
  quantity: ['quantity', 'qty'],
  customerType: ['customer_type', 'customertype', 'customer type'],
  pinCode: ['pin_code', 'pincode', 'pin code', 'pin'],
  pricingClass: ['pricing_class', 'pricingclass', 'class'],
  price: ['price', 'price_rupees', 'rate'],
  minQuantity: ['min_quantity', 'min_qty'],
  maxQuantity: ['max_quantity', 'max_qty'],
  effectiveFrom: ['effective_from', 'start_date', 'from'],
  nameEn: ['name_en', 'name_english', 'name'],
  nameHi: ['name_hi', 'name_hindi'],
  categoryCode: ['category_code', 'category'],
  unitCode: ['unit_code', 'unit'],
  visibility: ['visibility'],
  customerTypes: ['customer_types'],
  pinCodes: ['pin_codes'],
  taxCode: ['tax_code', 'hsn', 'hsn_code'],
  gstPercent: ['gst_percent', 'gst'],
  supplier: ['supplier', 'supplier_name', 'name'],
  email: ['email', 'e-mail'],
  addressLabel: ['address_label', 'address', 'label'],
  amount: ['amount', 'amount_rupees', 'balance'],
  balanceType: ['balance_type', 'type'],
  asOfDate: ['as_of_date', 'date'],
  note: ['note', 'remarks'],
  fullName: ['full_name', 'full name', 'customer_name'],
  mobile: ['mobile', 'mobile_number', 'phone'],
  businessName: ['business_name', 'business name', 'shop_name'],
  addressLine1: ['address_line1', 'address_line_1'],
  addressLine2: ['address_line2', 'address_line_2'],
  landmark: ['landmark'],
  alternateMobile: ['alternate_mobile'],
  gstin: ['gstin'],
  descriptionEn: ['description_en'],
  descriptionHi: ['description_hi'],
};

/** Quick check of the chosen file. The type the browser reports for .csv is unreliable, so only the ending and the size are checked. */
export function checkCsvFile({ name, size }) {
  const dot = typeof name === 'string' ? name.lastIndexOf('.') : -1;
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
  if (ext !== 'csv') return { ok: false, reason: 'EXTENSION_MISMATCH' };
  if (!Number.isInteger(size) || size < 1) return { ok: false, reason: 'SIZE_NOT_VALID' };
  if (size > IMPORT_MAX_BYTES) return { ok: false, reason: 'FILE_TOO_LARGE' };
  return { ok: true };
}

/**
 * The CSV file to work with: a .csv as chosen, or the first sheet of an .xlsx turned into one here in the browser (D-0280).
 * Returns { ok: true, file } or { ok: false, key } with the message to show.
 */
export async function asCsvFile(file) {
  if (!/\.xlsx$/i.test(file?.name ?? '')) {
    const verdict = checkCsvFile(file);
    return verdict.ok ? { ok: true, file } : { ok: false, key: fileProblemKey(verdict) };
  }
  if (file.size > XLSX_MAX_BYTES) return { ok: false, key: 'im_msg_xlsx_TOO_LARGE' };
  let csv;
  try {
    csv = xlsxToCsv(new Uint8Array(await file.arrayBuffer()));
  } catch (err) {
    return { ok: false, key: err instanceof XlsxError ? `im_msg_xlsx_${err.code}` : 'im_msg_unreadable' };
  }
  const made = new File([csv], file.name.replace(/\.xlsx$/i, '.csv'), { type: 'text/csv' });
  const verdict = checkCsvFile(made);
  return verdict.ok ? { ok: true, file: made } : { ok: false, key: fileProblemKey(verdict) };
}

/** The headings of the first line of a CSV text (quotes understood). Empty headings are dropped. */
export function headingsOf(text) {
  const t = typeof text === 'string' && text.charCodeAt(0) === 0xfeff ? text.slice(1) : String(text ?? '');
  const out = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < t.length; i += 1) {
    const ch = t[i];
    if (quoted) {
      if (ch === '"' && t[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      out.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') break;
    else cell += ch;
  }
  out.push(cell);
  return out.map((h) => h.trim()).filter((h) => h !== '');
}

/** A first guess for each field from the file headings: { sku: 'SKU', quantity: 'Qty' }. Fields with no match are left out. */
export function guessMapping(headings, fields = IMPORT_FIELDS) {
  const lower = headings.map((h) => h.toLowerCase());
  const mapping = {};
  for (const f of fields) {
    const at = lower.findIndex((h) => GUESS[f.id].includes(h));
    if (at >= 0 && !Object.values(mapping).includes(headings[at])) mapping[f.id] = headings[at];
  }
  return mapping;
}

/** The request body for validate from the chosen columns. Returns { body } or { problems: [code] }. */
export function buildValidateRequest(choice, fields = IMPORT_FIELDS) {
  const problems = [];
  const mapping = {};
  const used = new Set();
  for (const f of fields) {
    const heading = choice?.[f.id] ?? '';
    if (heading === '') {
      if (f.required) problems.push(`${f.id}_REQUIRED`);
      continue;
    }
    if (used.has(heading)) problems.push(`${f.id}_REUSED`);
    used.add(heading);
    mapping[f.id] = heading;
  }
  return problems.length ? { problems } : { body: { mapping, dryRun: true } };
}

export const isChecked = (job) => job?.status === 'VALIDATED';
export const canPost = (job, confirmed) =>
  isChecked(job) && job.validRows > 0 && confirmed === true && typeof job.validationToken === 'string';

/** Which message key explains a failed call. */
export function importFailure(status, code) {
  if (status === 0) return 'network';
  if (status === 403) return code === 'STEP_UP_CANCELLED' ? 'cancelled' : 'denied';
  if (status === 404) return 'gone';
  if (status === 409) {
    const known = {
      LOCATION_NOT_VALIDATED: 'location',
      VALIDATION_TOKEN_INVALID: 'token',
      IMPORT_BUSY: 'busy',
      IMPORT_ALREADY_COMMITTED: 'committed',
      FILE_ALREADY_USED: 'used',
      IMPORT_NOT_VALIDATED: 'notchecked',
    };
    return known[code] ?? 'conflict';
  }
  if (status === 422) return code === 'IMPORT_TYPE_NOT_AVAILABLE' ? 'type' : 'invalid';
  if (status === 429) return 'slow';
  return 'failed';
}

/** Which message key explains a refused upload or a refused file choice. `r` is { reason, status, code } as the upload step gives it. */
export function fileProblemKey(r) {
  const reason = r?.reason;
  if (reason === 'EXTENSION_MISMATCH' || reason === 'TYPE_NOT_ALLOWED') return 'im_msg_ext';
  if (reason === 'SIZE_NOT_VALID') return 'im_msg_size';
  if (reason === 'FILE_TOO_LARGE') return 'im_msg_big';
  if (reason === 'TYPE_MISMATCH' || reason === 'NOT_A_VALID_FILE' || reason === 'ACTIVE_CONTENT') return 'im_msg_notcsv';
  if (r?.status === 0 || r?.code === 'NETWORK') return 'im_msg_network';
  if (r?.status === 403) return 'im_msg_denied';
  if (r?.status === 429) return 'im_msg_slow';
  return 'im_msg_uploadfailed';
}
