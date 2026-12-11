// The price forms (price rules and pricing classes): what the person typed -> the request body, and back.
// The checks are the SAME functions the API runs (packages/shared), so the page cannot disagree with the server; the server still decides.
// No price, tax or quantity is ever filled in for the person: a blank price stays blank and is refused, not guessed.
import { checkPricingClass } from '@kpf/shared/catalogue-rules';
import { checkPriceRule, CUSTOMER_TYPES, MAX_SLABS } from '@kpf/shared/price-rule-rules';
import { optionalBilingual, bilingual } from './catalogue-form.js';
import { scheduleIso } from './content-rules.js';

export { CUSTOMER_TYPES, MAX_SLABS };

const trim = (v) => String(v ?? '').trim();

/** "250", "250.5" or "250.50" rupees as whole paise. Blank is { ok:true, value:undefined } (not set); anything else is refused. */
export function rupeesToPaise(text) {
  const s = trim(text);
  if (s === '') return { ok: true, value: undefined };
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(s)) return { ok: false, reason: 'RUPEES_FORMAT' };
  const [whole, fraction = ''] = s.split('.');
  return { ok: true, value: Number(whole) * 100 + Number(fraction.padEnd(2, '0')) };
}

/** Whole paise as the text for a box ("250.00"), or blank when there is no price. */
export function paiseToRupees(paise) {
  if (!Number.isInteger(paise) || paise < 0) return '';
  return `${Math.floor(paise / 100)}.${String(paise % 100).padStart(2, '0')}`;
}

/** An instant as the text of a date-time box in Indian time ("2026-12-20T09:30"), or blank. India has no daylight saving. */
export function istLocal(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Date(d.getTime() + 330 * 60 * 1000).toISOString().slice(0, 16);
}

// ---------------------------------------------------------------- price rules
export const emptySlab = () => ({ min: '', max: '', price: '' });
export const emptyRule = () => ({
  productId: '',
  variantId: '',
  customerType: '',
  pinCodeId: '',
  pricingClassId: '',
  unitCode: '',
  mode: 'FLAT', // FLAT | SLABS
  price: '',
  slabs: [emptySlab()],
  from: '',
  to: '',
});

/** A rule as the API returned it -> the boxes of the form (an edit starts from exactly what is stored). */
export const ruleToForm = (r) => ({
  productId: r.productId ?? '',
  variantId: r.variantId ?? '',
  customerType: r.customerType ?? '',
  pinCodeId: r.pinCodeId ?? '',
  pricingClassId: r.pricingClassId ?? '',
  unitCode: r.unitCode ?? '',
  mode: Array.isArray(r.quantitySlabs) && r.quantitySlabs.length > 0 ? 'SLABS' : 'FLAT',
  price: paiseToRupees(r.unitPricePaise),
  slabs:
    Array.isArray(r.quantitySlabs) && r.quantitySlabs.length > 0
      ? r.quantitySlabs.map((s) => ({ min: s.minimumQuantity ?? '', max: s.maximumQuantity ?? '', price: paiseToRupees(s.unitPricePaise) }))
      : [emptySlab()],
  from: istLocal(r.effectiveFrom),
  to: r.effectiveTo ? istLocal(r.effectiveTo) : '',
});

const RULE_FIELDS = {
  productId: 'productId',
  variantId: 'variantId',
  customerType: 'customerType',
  pinCodeId: 'pinCodeId',
  pricingClassId: 'pricingClassId',
  unitCode: 'unitCode',
  unitPricePaise: 'price',
  perGramPricePaise: 'price',
  quantitySlabs: 'slabs',
  effectiveFrom: 'from',
  effectiveTo: 'to',
};

/** A path from a check or from the API ("quantitySlabs.1.minimumQuantity") -> the name of the box it belongs to ("slab1min"). */
export function ruleField(path) {
  const m = /^quantitySlabs(?:\.|\[)(\d+)\]?\.(minimumQuantity|maximumQuantity|unitPricePaise)$/.exec(String(path ?? ''));
  if (m) return `slab${m[1]}${m[2] === 'minimumQuantity' ? 'min' : m[2] === 'maximumQuantity' ? 'max' : 'price'}`;
  return RULE_FIELDS[path] ?? 'form';
}

/** The API's refusals ([{ path, message }]) as form problems. */
export const ruleServerProblems = (errors) => (errors ?? []).map((e) => ({ field: ruleField(e.path), reason: e.message }));

/** The typed form -> a request body, or the problems found. The problems are { field, reason } with the box names above. */
export function checkRuleForm(form) {
  const problems = [];
  const body = {
    productId: trim(form.productId),
    customerType: trim(form.customerType),
    pinCodeId: trim(form.pinCodeId),
    unitCode: trim(form.unitCode),
  };
  if (trim(form.variantId) !== '') body.variantId = trim(form.variantId);
  if (trim(form.pricingClassId) !== '') body.pricingClassId = trim(form.pricingClassId);

  if (form.mode === 'SLABS') {
    body.quantitySlabs = form.slabs.map((s, i) => {
      const price = rupeesToPaise(s.price);
      if (!price.ok) problems.push({ field: `slab${i}price`, reason: price.reason });
      const slab = { minimumQuantity: trim(s.min), unitPricePaise: price.ok ? price.value : undefined };
      if (trim(s.max) !== '') slab.maximumQuantity = trim(s.max);
      return slab;
    });
  } else {
    const price = rupeesToPaise(form.price);
    if (!price.ok) problems.push({ field: 'price', reason: price.reason });
    else if (price.value !== undefined) body.unitPricePaise = price.value;
  }

  const from = trim(form.from);
  body.effectiveFrom = from === '' ? undefined : (scheduleIso(from) ?? from);
  const to = trim(form.to);
  if (to !== '') body.effectiveTo = scheduleIso(to) ?? to;

  const checked = checkPriceRule(body);
  if (!checked.ok) {
    const own = { field: ruleField(checked.field), reason: checked.reason };
    // A price that could not be read has its own problem already; do not add a second one for the same box.
    if (!problems.some((p) => p.field === own.field)) problems.push(own);
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true, body };
}

/** A slab list row for the screen: the price in rupees, or "N price bands" as words are the screen's job. */
export const slabCount = (rule) => (Array.isArray(rule.quantitySlabs) ? rule.quantitySlabs.length : 0);

// ---------------------------------------------------------------- pricing classes
export const emptyClass = () => ({ code: '', nameEn: '', nameHi: '', descEn: '', descHi: '', status: 'ACTIVE' });
export const classToForm = (c) => ({
  code: c.code ?? '',
  nameEn: c.name?.en ?? '',
  nameHi: c.name?.hi ?? '',
  descEn: c.description?.en ?? '',
  descHi: c.description?.hi ?? '',
  status: c.status ?? 'ACTIVE',
});

const CLASS_FIELDS = { code: 'code', name: 'name', description: 'description', status: 'status' };

export function checkClassForm(form) {
  const body = { code: trim(form.code), name: bilingual(form.nameEn, form.nameHi), status: form.status };
  const d = optionalBilingual(form.descEn, form.descHi);
  if (d) body.description = d;
  const checked = checkPricingClass(body);
  return checked.ok
    ? { ok: true, body }
    : { ok: false, problems: [{ field: CLASS_FIELDS[checked.field] ?? 'form', reason: checked.reason }] };
}
export const classServerProblems = (errors) => (errors ?? []).map((e) => ({ field: CLASS_FIELDS[e.path] ?? 'form', reason: e.message }));
