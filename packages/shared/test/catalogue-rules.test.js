import test from 'node:test';
import assert from 'node:assert/strict';
import { catalogueRules as r } from '../src/index.js';

const bi = { en: 'Kilogram', hi: 'किलोग्राम' };

test('bilingual text needs both languages, trimmed, within the limit', () => {
  assert.deepEqual(r.cleanBilingual({ en: '  Live   birds ', hi: 'जीवित पक्षी' }), { en: 'Live birds', hi: 'जीवित पक्षी' });
  assert.equal(r.cleanBilingual({ en: 'only', hi: ' ' }), null);
  assert.equal(r.cleanBilingual({ en: 'x'.repeat(201), hi: 'y' }), null);
  assert.equal(r.cleanBilingual(null), null);
});

test('decimal: exact positive text only', () => {
  assert.equal(r.positiveDecimal('0.001'), '0.001');
  assert.equal(r.positiveDecimal('1000'), '1000');
  for (const bad of ['0', '0.000', '-1', '1e3', '1.', '.5', '1,5', 1000, '1234567890123', '0.1234567'])
    assert.equal(r.positiveDecimal(bad), null, String(bad));
});

test('unit: code format, precision range, base and factor travel together', () => {
  assert.equal(r.checkUnit({ code: 'KG', name: bi, precision: 3 }).ok, true);
  assert.equal(r.checkUnit({ code: 'kg', name: bi, precision: 3 }).reason, 'CODE_FORMAT');
  assert.equal(r.checkUnit({ code: 'KG', name: bi, precision: 7 }).reason, 'PRECISION_RANGE');
  assert.equal(r.checkUnit({ code: 'G', name: bi, precision: 0, baseUnitCode: 'KG' }).reason, 'BASE_AND_FACTOR_TOGETHER');
  assert.equal(r.checkUnit({ code: 'G', name: bi, precision: 0, conversionFactor: '2' }).reason, 'BASE_AND_FACTOR_TOGETHER');
  assert.equal(r.checkUnit({ code: 'G', name: bi, precision: 0, baseUnitCode: 'G', conversionFactor: '2' }).reason, 'NOT_ITSELF');
  assert.equal(r.checkUnit({ code: 'G', name: bi, precision: 0, baseUnitCode: 'KG', conversionFactor: '0' }).reason, 'POSITIVE_DECIMAL');
  assert.deepEqual(
    r.checkUnit({ code: 'G', name: bi, precision: 0, baseUnitCode: 'KG', conversionFactor: '0.001' }).value.conversionFactor,
    '0.001',
  );
});

test('unit edit: the code and the conversion are fixed', () => {
  const stored = { code: 'G', baseUnitCode: 'KG', conversionFactor: '0.001' };
  assert.equal(r.unitEditProblem(stored, { code: 'G', baseUnitCode: 'KG', conversionFactor: '0.001' }), null);
  assert.equal(r.unitEditProblem(stored, { code: 'GM', baseUnitCode: 'KG', conversionFactor: '0.001' }), 'CODE_IS_FIXED');
  assert.equal(r.unitEditProblem(stored, { code: 'G', baseUnitCode: 'KG', conversionFactor: '0.002' }), 'CONVERSION_IS_FIXED');
  assert.equal(r.unitEditProblem(stored, { code: 'G', baseUnitCode: null, conversionFactor: null }), 'CONVERSION_IS_FIXED');
});

test('pricing class and category: codes, names, status, sort order', () => {
  assert.equal(r.checkPricingClass({ code: 'WHOLESALE', name: bi, status: 'ACTIVE' }).ok, true);
  assert.equal(r.checkPricingClass({ code: 'w', name: bi, status: 'ACTIVE' }).reason, 'CODE_FORMAT');
  assert.equal(r.checkPricingClass({ code: 'WHOLESALE', name: bi, status: 'LIVE' }).reason, 'STATUS_NOT_VALID');
  assert.equal(r.checkCategory({ code: 'LIVE-BIRDS', name: bi }).value.sortOrder, 0);
  assert.equal(r.checkCategory({ code: 'LIVE-BIRDS', name: bi, sortOrder: -1 }).reason, 'SORT_ORDER_RANGE');
  assert.equal(r.checkCategory({ code: 'LIVE-BIRDS', name: bi, isActive: 'yes' }).reason, 'NOT_BOOLEAN');
});

test('category status moves only by publish and archive; depth is two; publish means now', () => {
  assert.equal(r.categoryActivityProblem('PUBLISHED', true), null);
  assert.equal(r.categoryActivityProblem('DRAFT', undefined), null);
  assert.equal(r.categoryActivityProblem('PUBLISHED', false), 'USE_PUBLISH_OR_ARCHIVE');
  assert.equal(r.categoryActivityProblem('INACTIVE', true), 'USE_PUBLISH_OR_ARCHIVE');
  assert.equal(r.depthProblem(1), null);
  assert.equal(r.depthProblem(2), 'TOO_DEEP');
  assert.equal(r.checkPublish({ publishNow: true }).ok, true);
  assert.equal(r.checkPublish({}).reason, 'PUBLISH_NOW_REQUIRED');
  assert.equal(r.checkPublish({ publishAt: '2030-01-01T00:00:00Z', publishNow: true }).reason, 'SCHEDULING_NOT_BUILT');
  // Products and categories can also be set for a time: one minute to a year ahead (D-0275).
  const now = new Date('2026-12-22T00:00:00Z');
  const at = (body) => r.checkScheduledPublish(body, now);
  assert.deepEqual(at({ publishNow: true }).value, { at: null });
  assert.equal(at({ publishAt: '2026-12-22T00:01:00Z' }).value.at.toISOString(), '2026-12-22T00:01:00.000Z');
  assert.equal(at({ publishAt: '2027-12-22T00:00:00Z' }).ok, true);
  for (const [body, reason] of [
    [{}, 'PUBLISH_NOW_REQUIRED'],
    [{ publishAt: '2027-01-01T00:00:00Z', publishNow: true }, 'NOT_WITH_PUBLISH_NOW'],
    [{ publishAt: 'soon' }, 'DATE_NOT_VALID'],
    [{ publishAt: '2026-12-22T00:00:59Z' }, 'MUST_BE_IN_THE_NEXT_YEAR'],
    [{ publishAt: '2027-12-22T00:00:01Z' }, 'MUST_BE_IN_THE_NEXT_YEAR'],
  ])
    assert.equal(at(body).reason, reason, JSON.stringify(body));
});
