import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bpsToPercent,
  checkCategoryForm,
  checkProductForm,
  checkUnitForm,
  checkVariantRows,
  emptyProduct,
  percentToBps,
  productToForm,
  quoted,
  serverProblems,
  variantsToRows,
} from '../lib/catalogue-form.js';

const id = (c) => c.repeat(24);
const filled = (over = {}) => ({
  ...emptyProduct(),
  sku: 'LIVE-BIRD',
  nameEn: 'Live bird',
  nameHi: 'जीवित पक्षी',
  categoryId: id('a'),
  unitId: id('b'),
  ...over,
});

test('percent <-> basis points: exact, two decimals at most, blank is "not set", never rounds silently', () => {
  assert.deepEqual(percentToBps('5'), { ok: true, value: 500 });
  assert.deepEqual(percentToBps('2.5'), { ok: true, value: 250 });
  assert.deepEqual(percentToBps('12.25'), { ok: true, value: 1225 });
  assert.deepEqual(percentToBps('0'), { ok: true, value: 0 });
  assert.deepEqual(percentToBps('100'), { ok: true, value: 10000 });
  assert.deepEqual(percentToBps('  '), { ok: true, value: undefined });
  for (const bad of ['5.123', '-1', '5%', 'abc', '1e2', '5,5', '100.01', '101']) assert.equal(percentToBps(bad).ok, false, bad);
  assert.equal(percentToBps('101').reason, 'RATE_RANGE');
  assert.equal(percentToBps('5.123').reason, 'PERCENT_FORMAT');
  assert.equal(bpsToPercent(500), '5');
  assert.equal(bpsToPercent(250), '2.5');
  assert.equal(bpsToPercent(1000), '10');
  assert.equal(bpsToPercent(0), '0');
  assert.equal(bpsToPercent(undefined), '');
  for (const bps of [0, 1, 50, 250, 500, 1225, 1800, 10000]) assert.equal(percentToBps(bpsToPercent(bps)).value, bps, String(bps));
});

test('product form: a plain product is accepted; optional boxes left blank are left out; nothing is invented', () => {
  const r = checkProductForm(filled());
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(Object.keys(r.body).sort(), [
    'categoryId',
    'imageAssetIds',
    'name',
    'orderable',
    'serviceability',
    'sku',
    'unitId',
    'visibility',
  ]);
  assert.equal(r.body.orderable, true);
  assert.equal(checkProductForm(filled({ orderable: false })).body.orderable, false, 'shown but not taking orders (D-0297)');
  assert.deepEqual(r.body.serviceability, { pinCodeIds: [], customerTypes: [] });
  assert.equal('taxCode' in r.body, false);
  assert.equal('gstRateBps' in r.body, false, 'no GST rate is assumed');
});

test('product form: tax code, GST rate, texts and customer types go through; the chosen PIN codes and pictures are sent', () => {
  const r = checkProductForm(
    filled({
      taxCode: '0105',
      gst: '5',
      descEn: 'About',
      descHi: 'बारे में',
      types: ['RESTAURANT', 'TRADER'],
      pinCodeIds: [id('c')],
      imageAssetIds: [id('d')],
    }),
  );
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.body.gstRateBps, 500);
  assert.equal(r.body.taxCode, '0105');
  assert.deepEqual(r.body.description, { en: 'About', hi: 'बारे में' });
  assert.deepEqual(r.body.serviceability.customerTypes, ['TRADER', 'RESTAURANT'], 'always in the fixed order');
  assert.deepEqual(r.body.serviceability.pinCodeIds, [id('c')]);
  assert.deepEqual(r.body.imageAssetIds, [id('d')]);
  assert.equal(checkProductForm(filled({ gst: '0' })).body.gstRateBps, 0, 'a rate of 0 is a value');
});

test('product form: each refusal points at its own box', () => {
  const field = (over) => checkProductForm(filled(over)).problems?.[0]?.field;
  assert.equal(field({ sku: 'bad sku' }), 'sku');
  assert.equal(field({ nameHi: '' }), 'name');
  assert.equal(field({ categoryId: '' }), 'categoryId');
  assert.equal(field({ unitId: '' }), 'unitId');
  assert.equal(field({ taxCode: '12' }), 'taxCode');
  assert.equal(field({ gst: '5.555' }), 'gst');
  assert.equal(field({ descEn: 'only English' }), 'description', 'a half-filled pair is refused, not completed');
  assert.equal(field({ storageHi: 'केवल हिंदी' }), 'storage');
  assert.equal(field({ qualityEn: 'x' }), 'quality');
});

test('product form: an existing product round-trips unchanged (so an edit cannot erase the GST rate)', () => {
  const p = {
    sku: 'LIVE-BIRD',
    name: { en: 'Live bird', hi: 'जीवित पक्षी' },
    description: { en: 'd', hi: 'ड' },
    categoryId: id('a'),
    unitId: id('b'),
    visibility: 'HIDDEN',
    serviceability: { pinCodeIds: [id('c')], customerTypes: ['SHOP_OWNER', 'TRADER'] },
    imageAssetIds: [id('d')],
    taxCode: '0105',
    gstRateBps: 250,
  };
  const r = checkProductForm(productToForm(p));
  assert.deepEqual(r.body.serviceability.pinCodeIds, p.serviceability.pinCodeIds);
  assert.deepEqual(r.body.imageAssetIds, p.imageAssetIds);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.body.gstRateBps, 250);
  assert.equal(r.body.unitId, p.unitId);
  assert.equal(r.body.visibility, 'HIDDEN');
  assert.deepEqual(r.body.serviceability.customerTypes, ['TRADER', 'SHOP_OWNER']);
  const none = productToForm({ ...p, gstRateBps: undefined, taxCode: undefined });
  assert.equal(none.gst, '');
  assert.equal(checkProductForm(none).body.gstRateBps, undefined);
});

test('variants: rows check like the server list, existing variants keep their attributes, a bad row is named', () => {
  const rows = variantsToRows([
    {
      code: 'STD',
      name: { en: 'Standard', hi: 'मानक' },
      isActive: true,
      attributes: { weight: '2 kg' },
      attributesHi: { weight: { name: 'वज़न', value: '2 किलो' } },
    },
    { code: 'BIG', name: { en: 'Large', hi: 'बड़ा' }, isActive: false },
  ]);
  const ok = checkVariantRows(rows);
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.deepEqual(ok.body[0].attributes, { weight: '2 kg' });
  assert.equal(ok.body[1].isActive, false);
  assert.equal('attributes' in ok.body[1], false);
  const dup = checkVariantRows([...rows, { code: 'STD', nameEn: 'x', nameHi: 'x', active: true, existing: false }]);
  assert.deepEqual([dup.ok, dup.problems[0].reason, dup.problems[0].row], [false, 'DUPLICATE_CODE', 2]);
  const lower = checkVariantRows([{ code: 'std', nameEn: 'x', nameHi: 'x', active: true }]);
  assert.deepEqual([lower.problems[0].reason, lower.problems[0].row], ['CODE_FORMAT', 0]);
  assert.equal(checkVariantRows([]).problems[0].reason, 'VARIANT_COUNT');
  // the attributes box: one "name: value" per line, a value may hold a colon, an emptied box clears
  const typed = checkVariantRows([{ ...rows[0], details: 'Grade: A\n\nPacked at: 6:30', detailsHi: 'ग्रेड: ए\nपैकिंग: 6:30' }]);
  assert.deepEqual(typed.body[0].attributes, { Grade: 'A', 'Packed at': '6:30' });
  assert.deepEqual(typed.body[0].attributesHi.Grade, { name: 'ग्रेड', value: 'ए' });
  assert.equal(checkVariantRows([{ ...rows[0], details: 'Grade: A', detailsHi: '' }]).problems[0].reason, 'ATTRIBUTE_HINDI');
  assert.equal('attributes' in checkVariantRows([{ ...rows[0], details: ' ', detailsHi: '' }]).body[0], false);
  for (const details of ['Grade', 'Grade:', ': A', 'Grade: A\nGrade: B']) {
    const bad = checkVariantRows([rows[1], { ...rows[0], details }]);
    assert.deepEqual([bad.ok, bad.problems[0].reason, bad.problems[0].row], [false, 'ATTRIBUTE_LINE', 1], details);
  }
});

test('category form: status is never sent; parent blank means top level; sort order is a whole number', () => {
  const r = checkCategoryForm({ code: 'LIVE', nameEn: 'Live', nameHi: 'जीवित', descEn: '', descHi: '', parentId: '', sortOrder: '3' });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.body, { code: 'LIVE', name: { en: 'Live', hi: 'जीवित' }, parentId: null, sortOrder: 3 });
  assert.equal(checkCategoryForm({ code: 'l', nameEn: 'a', nameHi: 'b', parentId: '', sortOrder: '0' }).problems[0].field, 'code');
  assert.equal(checkCategoryForm({ code: 'LIVE', nameEn: 'a', nameHi: 'b', parentId: '', sortOrder: '-1' }).problems[0].field, 'sortOrder');
  assert.equal(checkCategoryForm({ code: 'LIVE', nameEn: 'a', nameHi: '', parentId: '', sortOrder: '0' }).problems[0].field, 'name');
});

test('unit form: base unit and factor go together; precision is 0 to 6 as one digit', () => {
  const base = { code: 'KG', nameEn: 'Kilogram', nameHi: 'किलोग्राम', precision: '3', baseUnitCode: '', factor: '', isActive: true };
  assert.equal(checkUnitForm(base).ok, true);
  const g = checkUnitForm({ ...base, code: 'G', baseUnitCode: 'KG', factor: '0.001' });
  assert.deepEqual([g.ok, g.body.baseUnitCode, g.body.conversionFactor], [true, 'KG', '0.001']);
  assert.equal(checkUnitForm({ ...base, code: 'G', baseUnitCode: 'KG' }).problems[0].field, 'factor');
  assert.equal(checkUnitForm({ ...base, code: 'G', factor: '2' }).problems[0].field, 'baseUnitCode');
  assert.equal(checkUnitForm({ ...base, precision: '7' }).problems[0].field, 'precision');
  assert.equal(checkUnitForm({ ...base, precision: '' }).problems[0].field, 'precision');
  assert.equal(checkUnitForm({ ...base, code: 'kg' }).problems[0].field, 'code');
});

test('server refusals are mapped onto the boxes; the version is sent as a quoted ETag', () => {
  const p = serverProblems([
    { path: 'serviceability.customerTypes', message: 'X' },
    { path: 'unitCode', message: 'Y' },
    { path: 'sku', message: 'SKU_IS_FIXED' },
    { path: 'conversionFactor', message: 'CONVERSION_IS_FIXED' },
  ]);
  assert.deepEqual(
    p.map((x) => x.field),
    ['types', 'form', 'sku', 'factor'],
  );
  assert.equal(quoted(3), '"3"');
});
