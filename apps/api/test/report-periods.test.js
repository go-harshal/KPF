import test from 'node:test';
import assert from 'node:assert/strict';
import { dashboardRange, describeRange, financialYearRange, monthRange, PeriodError, previousRange } from '../src/reports/periods.js';

const at = (iso) => new Date(iso);
const days = (r) => describeRange(r);

test('today and yesterday are IST days, even when UTC is still the day before', () => {
  const now = at('2026-12-10T20:00:00Z'); // 01:30 on 11 December in India
  assert.deepEqual(days(dashboardRange('TODAY', now)), { from: '2026-12-11', to: '2026-12-11', timeZone: 'Asia/Kolkata' });
  assert.deepEqual(days(dashboardRange('YESTERDAY', now)), { from: '2026-12-10', to: '2026-12-10', timeZone: 'Asia/Kolkata' });
  assert.equal(dashboardRange('TODAY', now).from.toISOString(), '2026-12-10T18:30:00.000Z');
});

test('week starts on Monday; month, financial quarter and financial year follow the April to March year', () => {
  const thu = at('2026-12-10T06:00:00Z');
  assert.deepEqual([days(dashboardRange('WEEK', thu)).from, days(dashboardRange('WEEK', thu)).to], ['2026-12-07', '2026-12-13']);
  const sun = at('2026-12-13T06:00:00Z');
  assert.equal(days(dashboardRange('WEEK', sun)).from, '2026-12-07');
  assert.deepEqual([days(dashboardRange('MONTH', thu)).from, days(dashboardRange('MONTH', thu)).to], ['2026-12-01', '2026-12-31']);
  assert.deepEqual([days(dashboardRange('QUARTER', thu)).from, days(dashboardRange('QUARTER', thu)).to], ['2026-10-01', '2026-12-31']);
  assert.deepEqual(
    [days(dashboardRange('FINANCIAL_YEAR', thu)).from, days(dashboardRange('FINANCIAL_YEAR', thu)).to],
    ['2026-04-01', '2027-03-31'],
  );
  const feb = at('2027-02-10T06:00:00Z');
  assert.deepEqual([days(dashboardRange('QUARTER', feb)).from, days(dashboardRange('QUARTER', feb)).to], ['2027-01-01', '2027-03-31']);
  assert.deepEqual(
    [days(dashboardRange('FINANCIAL_YEAR', feb)).from, days(dashboardRange('FINANCIAL_YEAR', feb)).to],
    ['2026-04-01', '2027-03-31'],
  );
  const may = at('2026-05-20T06:00:00Z');
  assert.deepEqual([days(dashboardRange('QUARTER', may)).from, days(dashboardRange('QUARTER', may)).to], ['2026-04-01', '2026-06-30']);
  const aug = at('2026-08-20T06:00:00Z');
  assert.deepEqual([days(dashboardRange('QUARTER', aug)).from, days(dashboardRange('QUARTER', aug)).to], ['2026-07-01', '2026-09-30']);
  const april = at('2026-04-01T00:00:00Z');
  assert.equal(days(dashboardRange('FINANCIAL_YEAR', april)).from, '2026-04-01');
  assert.equal(days(dashboardRange('FINANCIAL_YEAR', at('2026-03-31T10:00:00Z'))).from, '2025-04-01');
});

test('a custom range includes both days, must be real, in order and at most 400 days', () => {
  const now = at('2026-12-10T06:00:00Z');
  const r = dashboardRange('CUSTOM', now, { from: '2026-12-01', to: '2026-12-03' });
  assert.deepEqual([r.to - r.from], [3 * 86400000]);
  for (const [from, to, path] of [
    ['2026-12-03', '2026-12-01', 'to'],
    ['2026-02-30', '2026-03-01', 'from'],
    ['soon', '2026-03-01', 'from'],
    [undefined, '2026-03-01', 'from'],
    ['2025-01-01', '2026-12-31', 'to'],
  ])
    assert.throws(
      () => dashboardRange('CUSTOM', now, { from, to }),
      (e) => e instanceof PeriodError && e.path === path,
      `${from} ${to}`,
    );
  assert.throws(() => dashboardRange('MONTH', now, { from: '2026-12-01' }), PeriodError);
  assert.throws(() => dashboardRange('SOMEDAY', now), PeriodError);
});

test('monthly and financial-year report periods', () => {
  assert.equal(monthRange(2026, 12).to.toISOString(), '2026-12-31T18:30:00.000Z');
  assert.equal(monthRange(2026, 2).to.toISOString(), '2026-02-28T18:30:00.000Z');
  assert.deepEqual(describeRange(financialYearRange('2026-27')), { from: '2026-04-01', to: '2027-03-31', timeZone: 'Asia/Kolkata' });
  assert.deepEqual(describeRange(financialYearRange('2099-00')), { from: '2099-04-01', to: '2100-03-31', timeZone: 'Asia/Kolkata' });
  for (const bad of ['2026', '2026-28', '26-27', '1999-00', '2026/27', undefined])
    assert.throws(() => financialYearRange(bad), PeriodError, String(bad));
});

test('the period before: the whole one when the chosen period is over, the same length of it while it is running (D-0301)', () => {
  const at = (s) => new Date(`${s}+05:30`);
  const run = (name, now, extra) => {
    const range = dashboardRange(name, now, extra);
    const p = previousRange(name, range, now);
    return [p.from.toISOString(), p.to.toISOString(), p.sameElapsed];
  };
  const iso = (s) => at(s).toISOString();
  const now = at('2026-03-31T12:00:00');
  // 30.5 days of March have passed; February is shorter, so all of it is taken
  assert.deepEqual(run('MONTH', now), [iso('2026-02-01T00:00:00'), iso('2026-03-01T00:00:00'), true]);
  assert.deepEqual(run('MONTH', at('2026-01-10T06:00:00')), [iso('2025-12-01T00:00:00'), iso('2025-12-10T06:00:00'), true]);
  assert.deepEqual(run('TODAY', now), [iso('2026-03-30T00:00:00'), iso('2026-03-30T12:00:00'), true]);
  assert.deepEqual(run('YESTERDAY', now), [iso('2026-03-29T00:00:00'), iso('2026-03-30T00:00:00'), false]);
  assert.deepEqual(run('QUARTER', at('2026-04-02T00:00:00')), [iso('2026-01-01T00:00:00'), iso('2026-01-02T00:00:00'), true]);
  assert.deepEqual(run('FINANCIAL_YEAR', at('2026-04-02T00:00:00')), [iso('2025-04-01T00:00:00'), iso('2025-04-02T00:00:00'), true]);
  assert.deepEqual(run('CUSTOM', now, { from: '2026-03-01', to: '2026-03-10' }), [
    iso('2026-02-19T00:00:00'),
    iso('2026-03-01T00:00:00'),
    false,
  ]);
});
