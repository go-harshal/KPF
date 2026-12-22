// Customer import rules (PRD 19.1; D-0318), pure: the columns and what one row says. No database, no file.
// One row becomes one onboarding DRAFT: no password, no consent. The customer finishes it through the hand-off link (PRD 7.3),
// so nobody is signed up without their own agreement.
import { addressRules, onboardingRules } from '@kpf/shared';

export const CUSTOMER_FIELDS = Object.freeze([
  'fullName',
  'mobile',
  'email',
  'businessName',
  'customerTypes',
  'addressLine1',
  'addressLine2',
  'landmark',
  'pinCode',
  'alternateMobile',
  'gstin',
]);
export const CUSTOMER_REQUIRED_FIELDS = Object.freeze([
  'fullName',
  'mobile',
  'email',
  'businessName',
  'customerTypes',
  'addressLine1',
  'pinCode',
]);

export function readCustomerRow(cells, columns) {
  const at = (f) => (f in columns ? (cells[columns[f]] ?? '').trim() : '');
  return {
    fullName: at('fullName').replace(/\s+/g, ' '),
    mobile: at('mobile'),
    email: at('email'),
    businessName: at('businessName').replace(/\s+/g, ' '),
    // several types are written with ; or | between them: TRADER;RESTAURANT
    customerTypes: at('customerTypes')
      .toUpperCase()
      .split(/[;|]/)
      .map((v) => v.trim().replace(/\s+/g, '_'))
      .filter(Boolean),
    addressLine1: at('addressLine1'),
    addressLine2: at('addressLine2'),
    landmark: at('landmark'),
    pinCode: at('pinCode'),
    alternateMobile: at('alternateMobile'),
    gstin: at('gstin').toUpperCase(),
  };
}

// which column a refused draft field came from
const COLUMN_OF = Object.freeze({
  'customerData.fullName': 'fullName',
  'customerData.mobile': 'mobile',
  'customerData.email': 'email',
  'customerData.businessName': 'businessName',
  'customerData.alternateMobile': 'alternateMobile',
  'customerData.gstin': 'gstin',
  requestedCustomerTypes: 'customerTypes',
});

/**
 * The checks a row can fail on its own: the same rules the assisted sign-up form is held to.
 * Returns { ok:true, value:{ customerData, requestedCustomerTypes, address, mobileKey, emailKey } } or { ok:false, field, code }.
 */
export function checkCustomerRow(row) {
  const bad = (field, code) => ({ ok: false, field, code });
  for (const f of CUSTOMER_REQUIRED_FIELDS) if (row[f].length === 0) return bad(f, 'FIELD_REQUIRED');
  const customerData = {
    fullName: row.fullName,
    mobile: row.mobile,
    email: row.email,
    businessName: row.businessName,
    ...(row.alternateMobile ? { alternateMobile: row.alternateMobile } : {}),
    ...(row.gstin ? { gstin: row.gstin } : {}),
  };
  const draft = onboardingRules.checkDraftData({ customerData, requestedCustomerTypes: row.customerTypes });
  if (!draft.ok) return bad(COLUMN_OF[draft.field] ?? 'fullName', draft.reason);
  const address = addressRules.checkAddressFields({
    addressLine1: row.addressLine1,
    addressLine2: row.addressLine2,
    landmark: row.landmark,
  });
  if (!address.ok) return bad(address.field, address.reason === 'TOO_LONG' ? 'TEXT_TOO_LONG' : 'TEXT_TOO_SHORT');
  if (!/^\d{6}$/.test(row.pinCode)) return bad('pinCode', 'PIN_CODE_NOT_VALID');
  return {
    ok: true,
    value: {
      customerData,
      requestedCustomerTypes: row.customerTypes,
      address: Object.fromEntries(Object.entries(address.value).filter(([, v]) => v !== null)),
      mobileKey: draft.value.mobileKey,
      emailKey: draft.value.emailKey,
    },
  };
}
