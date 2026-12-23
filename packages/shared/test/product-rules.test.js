import test from 'node:test';
import assert from 'node:assert/strict';
import { productRules as r } from '../src/index.js';

const bi = { en: 'Live broiler', hi: 'जीवित ब्रॉयलर' };
const id = 'a'.repeat(24);
const body = (over = {}) => ({
  sku: 'BROILER-LIVE',
  name: bi,
  categoryId: id,
  unitId: id,
  visibility: 'VISIBLE',
  serviceability: { pinCodeIds: [], customerTypes: [] },
  ...over,
});

test('product: a draft needs no tax code, rate, PIN code or customer type', () => {
  const c = r.checkProduct(body());
  assert.equal(c.ok, true);
  assert.equal(c.value.taxCode, undefined);
  assert.deepEqual(c.value.imageAssetIds, []);
});

test('product: refusals name the field', () => {
  const cases = [
    [{ sku: 'bad sku' }, 'sku', 'SKU_FORMAT'],
    [{ name: { en: 'only', hi: '' } }, 'name', 'NAME_BOTH_LANGUAGES'],
    [{ categoryId: 'x' }, 'categoryId', 'ID_NOT_VALID'],
    [{ visibility: 'SHOWN' }, 'visibility', 'VISIBILITY_NOT_VALID'],
    [{ serviceability: { pinCodeIds: [id, id], customerTypes: [] } }, 'serviceability.pinCodeIds', 'IDS_NOT_VALID'],
    [{ serviceability: { pinCodeIds: [], customerTypes: ['KING'] } }, 'serviceability.customerTypes', 'CUSTOMER_TYPES_NOT_VALID'],
    [
      {
        imageAssetIds: Array(9)
          .fill(id)
          .map((x, i) => String(i).padStart(24, '0')),
      },
      'imageAssetIds',
      'IDS_NOT_VALID',
    ],
    [{ taxCode: '12' }, 'taxCode', 'TAX_CODE_FORMAT'],
    [{ gstRateBps: 10001 }, 'gstRateBps', 'RATE_RANGE'],
    [{ gstRateBps: 5.5 }, 'gstRateBps', 'RATE_RANGE'],
  ];
  for (const [over, field, reason] of cases) {
    const c = r.checkProduct(body(over));
    assert.deepEqual([c.ok, c.field, c.reason], [false, field, reason], field);
  }
  assert.equal(r.checkProduct(body({ taxCode: '0105', gstRateBps: 0 })).value.gstRateBps, 0, 'a zero rate is a value, not a missing one');
});

test('variants: unique codes, both languages, bounded attributes', () => {
  assert.equal(
    r.checkVariantList([
      { code: 'A', name: bi },
      { code: 'B', name: bi, attributes: { weight: '2 kg' }, attributesHi: { weight: { name: 'वज़न', value: '2 किलो' } } },
    ]).ok,
    true,
  );
  assert.equal(
    r.checkVariantList([
      { code: 'A', name: bi },
      { code: 'A', name: bi },
    ]).reason,
    'DUPLICATE_CODE',
  );
  assert.equal(r.checkVariantList([]).reason, 'VARIANT_COUNT');
  assert.equal(r.checkVariantList([{ code: 'a', name: bi }]).reason, 'CODE_FORMAT');
  assert.equal(r.checkVariantList([{ code: 'A', name: bi, attributes: { w: 2 } }]).reason, 'ATTRIBUTE_FORMAT');
  assert.equal(r.checkVariantList([{ code: 'A', name: bi, isActive: 'yes' }]).reason, 'NOT_BOOLEAN');
  // Hindi is required for every attribute, under the same name, and nothing extra.
  const hi = { name: 'वज़न', value: '2 किलो' };
  for (const attributesHi of [undefined, {}, { other: hi }, { weight: { name: 'वज़न', value: ' ' } }, { weight: hi, more: hi }])
    assert.equal(r.checkVariantList([{ code: 'A', name: bi, attributes: { weight: '2 kg' }, attributesHi }]).reason, 'ATTRIBUTE_HINDI');
});

test('publish: every missing piece is listed; a zero GST rate is fine; variants need one active', () => {
  const ready = { taxCode: '0105', gstRateBps: 0, serviceability: { pinCodeIds: [id], customerTypes: ['TRADER'] }, variants: [] };
  assert.deepEqual(r.publishProblems(ready, { categoryStatus: 'PUBLISHED', unitActive: true }), []);
  const empty = { taxCode: null, gstRateBps: null, serviceability: { pinCodeIds: [], customerTypes: [] }, variants: [] };
  assert.deepEqual(r.publishProblems(empty, { categoryStatus: 'DRAFT', unitActive: false }), [
    'CATEGORY_NOT_PUBLISHED',
    'UNIT_NOT_ACTIVE',
    'TAX_CODE_MISSING',
    'GST_RATE_MISSING',
    'NO_CUSTOMER_TYPE',
    'NO_PIN_CODE',
  ]);
  const off = { ...ready, variants: [{ isActive: false }] };
  assert.deepEqual(r.publishProblems(off, { categoryStatus: 'PUBLISHED', unitActive: true }), ['NO_ACTIVE_VARIANT']);
});

test('merge: update by code, add new, never remove, keep ids, bounded', () => {
  let n = 0;
  const mk = () => `new${++n}`;
  const cur = [{ _id: 'x1', code: 'A', name: bi, attributes: {}, isActive: true }];
  const out = r.mergeVariants(
    cur,
    [
      { code: 'A', name: { en: 'AA', hi: 'अ' }, attributes: { k: 'v' }, isActive: false },
      { code: 'B', name: bi, attributes: {}, isActive: true },
    ],
    mk,
  );
  assert.deepEqual(
    out.map((v) => [v._id, v.code, v.isActive]),
    [
      ['x1', 'A', false],
      ['new1', 'B', true],
    ],
  );
  assert.equal(cur[0].isActive, true, 'the input is not changed');
  const many = Array.from({ length: 30 }, (_, i) => ({ _id: `i${i}`, code: `C${i}`, name: bi, attributes: {}, isActive: true }));
  assert.equal(r.mergeVariants(many, [{ code: 'EXTRA', name: bi, attributes: {}, isActive: true }], mk), null);
});
