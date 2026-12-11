import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkClassForm,
  checkRuleForm,
  classServerProblems,
  emptyClass,
  emptyRule,
  istLocal,
  paiseToRupees,
  ruleField,
  ruleServerProblems,
  ruleToForm,
  rupeesToPaise,
} from '../lib/price-form.js';

const id = (c) => c.repeat(24);
const plain = (over = {}) => ({
  ...emptyRule(),
  productId: id('a'),
  customerType: 'TRADER',
  pinCodeId: id('b'),
  unitCode: 'KG',
  price: '250.50',
  from: '2026-12-20T09:30',
  ...over,
});

test('rupees <-> paise: exact, two decimals at most, blank is "not set", nothing is rounded', () => {
  assert.deepEqual(rupeesToPaise('250'), { ok: true, value: 25000 });
  assert.deepEqual(rupeesToPaise(' 250.5 '), { ok: true, value: 25050 });
  assert.deepEqual(rupeesToPaise('0.07'), { ok: true, value: 7 });
  assert.deepEqual(rupeesToPaise(''), { ok: true, value: undefined });
  for (const bad of ['250.555', '-1', '1e3', '12,50', 'abc', '.5', '₹250', '12345678'])
    assert.deepEqual(rupeesToPaise(bad), { ok: false, reason: 'RUPEES_FORMAT' }, bad);
  assert.equal(paiseToRupees(25050), '250.50');
  assert.equal(paiseToRupees(7), '0.07');
  assert.equal(paiseToRupees(undefined), '');
  assert.equal(paiseToRupees(-5), '');
  // a stored price comes back to the same box text and goes out as the same paise
  for (const p of [1, 99, 100, 25050, 99999999]) assert.equal(rupeesToPaise(paiseToRupees(p)).value, p);
});

test('India time: a typed time is read as India time and shown back as the same text', () => {
  assert.equal(istLocal('2026-12-20T04:00:00.000Z'), '2026-12-20T09:30');
  assert.equal(istLocal('2026-12-19T20:00:00.000Z'), '2026-12-20T01:30'); // crosses midnight
  assert.equal(istLocal('not a date'), '');
  const sent = checkRuleForm(plain({ from: '2026-12-20T09:30' }));
  assert.equal(sent.ok, true);
  assert.equal(sent.body.effectiveFrom, '2026-12-20T09:30:00+05:30');
  assert.equal(istLocal(sent.body.effectiveFrom), '2026-12-20T09:30');
});

test('a flat price goes out in paise; optional boxes left blank are left out; nothing is invented', () => {
  const r = checkRuleForm(plain());
  assert.equal(r.ok, true);
  assert.deepEqual(r.body, {
    productId: id('a'),
    customerType: 'TRADER',
    pinCodeId: id('b'),
    unitCode: 'KG',
    unitPricePaise: 25050,
    effectiveFrom: '2026-12-20T09:30:00+05:30',
  });
  const full = checkRuleForm(plain({ variantId: id('c'), pricingClassId: id('d'), to: '2027-01-20T09:30' }));
  assert.equal(full.body.variantId, id('c'));
  assert.equal(full.body.pricingClassId, id('d'));
  assert.equal(full.body.effectiveTo, '2027-01-20T09:30:00+05:30');
});

test('price bands: rows become slabs; the last one may stay open; bands must touch; a band price is its own box', () => {
  const ok = checkRuleForm(
    plain({
      mode: 'SLABS',
      price: '',
      slabs: [
        { min: '1', max: '10', price: '260' },
        { min: '10', max: '', price: '250.50' },
      ],
    }),
  );
  assert.equal(ok.ok, true);
  assert.equal(ok.body.unitPricePaise, undefined);
  assert.deepEqual(ok.body.quantitySlabs, [
    { minimumQuantity: '1', maximumQuantity: '10', unitPricePaise: 26000 },
    { minimumQuantity: '10', unitPricePaise: 25050 },
  ]);
  const gap = checkRuleForm(
    plain({
      mode: 'SLABS',
      slabs: [
        { min: '1', max: '10', price: '260' },
        { min: '11', max: '', price: '250' },
      ],
    }),
  );
  assert.deepEqual(gap.problems, [{ field: 'slab1min', reason: 'SLABS_MUST_TOUCH' }]);
  const typo = checkRuleForm(plain({ mode: 'SLABS', slabs: [{ min: '1', max: '', price: '12.345' }] }));
  assert.deepEqual(typo.problems, [{ field: 'slab0price', reason: 'RUPEES_FORMAT' }]);
  const nothing = checkRuleForm(plain({ mode: 'SLABS', slabs: [{ min: '1', max: '', price: '' }] }));
  assert.equal(nothing.ok, false);
  assert.equal(nothing.problems[0].field, 'slab0price');
});

test('each refusal points at its own box; a blank price or date is refused, never guessed', () => {
  const field = (over) => checkRuleForm(plain(over)).problems.map((p) => `${p.field}:${p.reason}`);
  assert.deepEqual(field({ price: '' }), ['price:PRICE_REQUIRED']);
  assert.deepEqual(field({ price: '12.345' }), ['price:RUPEES_FORMAT']);
  assert.deepEqual(field({ price: '0' }), ['price:PRICE_RANGE']);
  assert.deepEqual(field({ productId: '' }), ['productId:ID_NOT_VALID']);
  assert.deepEqual(field({ pinCodeId: 'x' }), ['pinCodeId:ID_NOT_VALID']);
  assert.deepEqual(field({ customerType: '' }), ['customerType:CUSTOMER_TYPE_NOT_VALID']);
  assert.deepEqual(field({ unitCode: '' }), ['unitCode:UNIT_CODE_NOT_VALID']);
  assert.deepEqual(field({ from: '' }), ['from:DATE_NOT_VALID']);
  assert.deepEqual(field({ from: 'tomorrow' }), ['from:DATE_NOT_VALID']);
  assert.deepEqual(field({ to: '2026-12-20T09:30' }), ['to:END_NOT_AFTER_START']);
  assert.deepEqual(field({ to: 'later' }), ['to:DATE_NOT_VALID']);
});

test('a stored rule round-trips unchanged (so an end-date edit sends the same price back)', () => {
  const stored = {
    id: id('9'),
    productId: id('a'),
    variantId: id('c'),
    customerType: 'RESTAURANT',
    pinCodeId: id('b'),
    pricingClassId: id('d'),
    unitCode: 'KG',
    quantitySlabs: [
      { minimumQuantity: '1', maximumQuantity: '10', unitPricePaise: 26000 },
      { minimumQuantity: '10', unitPricePaise: 25050 },
    ],
    effectiveFrom: '2026-12-20T04:00:00.000Z',
    effectiveTo: '2027-01-20T04:00:00.000Z',
    status: 'SCHEDULED',
    version: 3,
  };
  const form = ruleToForm(stored);
  assert.equal(form.mode, 'SLABS');
  const back = checkRuleForm(form);
  assert.equal(back.ok, true);
  assert.deepEqual(back.body.quantitySlabs, stored.quantitySlabs);
  assert.equal(new Date(back.body.effectiveFrom).getTime(), new Date(stored.effectiveFrom).getTime());
  assert.equal(new Date(back.body.effectiveTo).getTime(), new Date(stored.effectiveTo).getTime());
  const flat = checkRuleForm(
    ruleToForm({ ...stored, quantitySlabs: undefined, unitPricePaise: 25050, variantId: undefined, pricingClassId: undefined }),
  );
  assert.equal(flat.body.unitPricePaise, 25050);
  assert.equal('variantId' in flat.body, false);
  assert.equal('pricingClassId' in flat.body, false);
});

test('the API refusals are mapped onto the boxes', () => {
  assert.equal(ruleField('quantitySlabs.2.minimumQuantity'), 'slab2min');
  assert.equal(ruleField('quantitySlabs[0].maximumQuantity'), 'slab0max');
  assert.equal(ruleField('quantitySlabs.1.unitPricePaise'), 'slab1price');
  assert.equal(ruleField('effectiveTo'), 'to');
  assert.equal(ruleField('rule'), 'form');
  assert.deepEqual(ruleServerProblems([{ path: 'pinCodeId', message: 'PRODUCT_DOES_NOT_SERVE_THIS_PIN_CODE' }]), [
    { field: 'pinCodeId', reason: 'PRODUCT_DOES_NOT_SERVE_THIS_PIN_CODE' },
  ]);
});

test('pricing class form: code and both names are needed; description is a pair or nothing; status is a choice', () => {
  const ok = checkClassForm({ ...emptyClass(), code: 'WHOLESALE', nameEn: 'Wholesale', nameHi: 'थोक' });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.body, { code: 'WHOLESALE', name: { en: 'Wholesale', hi: 'थोक' }, status: 'ACTIVE' });
  assert.deepEqual(checkClassForm({ ...emptyClass(), code: 'bad code', nameEn: 'a', nameHi: 'b' }).problems, [
    { field: 'code', reason: 'CODE_FORMAT' },
  ]);
  assert.deepEqual(checkClassForm({ ...emptyClass(), code: 'RETAIL', nameEn: 'Retail', nameHi: '' }).problems, [
    { field: 'name', reason: 'NAME_BOTH_LANGUAGES' },
  ]);
  assert.equal(checkClassForm({ ...emptyClass(), code: 'RETAIL', nameEn: 'Retail', nameHi: 'खुदरा', descEn: 'Only English' }).ok, false);
  assert.equal(
    checkClassForm({ ...emptyClass(), code: 'RETAIL', nameEn: 'Retail', nameHi: 'खुदरा', status: 'INACTIVE' }).body.status,
    'INACTIVE',
  );
  assert.deepEqual(classServerProblems([{ path: 'code', message: 'CODE_IS_FIXED' }]), [{ field: 'code', reason: 'CODE_IS_FIXED' }]);
});

import { messages } from '../lib/i18n.js';
import { fill } from '../lib/format.js';
import { rateText, windowText } from '../lib/price-display.js';

test('fill puts values into {places} and leaves an unknown place as written', () => {
  assert.equal(fill('Band {n} of {total}', { n: 2, total: 3 }), 'Band 2 of 3');
  assert.equal(fill('Band {n} of {total}', { n: 2 }), 'Band 2 of {total}');
  assert.equal(fill('no places', { n: 2 }), 'no places');
});

test('a rule is written in words: one price, or its bands; the time in India time; both languages have every word', () => {
  const t = messages.en;
  assert.equal(rateText(t, { unitCode: 'KG', unitPricePaise: 25050 }, 'en'), '₹250.50 per KG');
  assert.equal(
    rateText(
      t,
      {
        unitCode: 'KG',
        quantitySlabs: [
          { minimumQuantity: '1', maximumQuantity: '10', unitPricePaise: 26000 },
          { minimumQuantity: '10', unitPricePaise: 25050 },
        ],
      },
      'en',
    ),
    '1 to 10 KG: ₹260.00; 10 KG and more: ₹250.50',
  );
  assert.equal(rateText(t, { unitCode: 'KG', unitPricePaise: 12345678 }, 'en'), '₹1,23,456.78 per KG');
  assert.match(windowText(t, { effectiveFrom: '2026-12-20T04:00:00.000Z' }, 'en'), /^From .*2026.*, no end time$/);
  assert.match(
    windowText(t, { effectiveFrom: '2026-12-20T04:00:00.000Z', effectiveTo: '2027-01-20T04:00:00.000Z' }, 'en'),
    /2026.* to .*2027/,
  );
  for (const key of Object.keys(messages.en).filter((k) => k.startsWith('prc') || /^cf_[rc]_/.test(k))) assert.ok(messages.hi[key], key);
  for (const key of ['prc_rate_flat', 'prc_band_range', 'prc_band_open', 'prc_window', 'prc_window_open'])
    assert.deepEqual(
      [...messages.hi[key].matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort(),
      [...messages.en[key].matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort(),
      key,
    );
});
