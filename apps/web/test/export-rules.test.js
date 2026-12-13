import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildExportRequest,
  currentFinancialStart,
  exportFailure,
  exportFileName,
  financialYearLabel,
  isFinal,
  lastYears,
} from '../lib/export-rules.js';

test('a monthly request sends year and month as text; the optional customer type only when chosen', () => {
  assert.deepEqual(buildExportRequest('SALES_MONTHLY', { year: '2026', month: '12' }).body, {
    exportType: 'SALES_MONTHLY',
    filters: { year: '2026', month: '12' },
    format: 'XLSX',
    watermark: true,
  });
  assert.deepEqual(buildExportRequest('SALES_MONTHLY', { year: 2026, month: '03', customerType: 'TRADER' }).body.filters, {
    year: '2026',
    month: '3',
    customerType: 'TRADER',
  });
  assert.deepEqual(buildExportRequest('SALES_MONTHLY', { year: '26', month: '13' }).problems, ['YEAR_NOT_VALID', 'MONTH_NOT_VALID']);
  assert.deepEqual(buildExportRequest('SALES_MONTHLY', { year: '1999', month: '0' }).problems, ['YEAR_NOT_VALID', 'MONTH_NOT_VALID']);
  assert.deepEqual(buildExportRequest('SALES_MONTHLY', { year: '2026', month: '1', customerType: 'ADMIN' }).problems, [
    'CUSTOMER_TYPE_NOT_VALID',
  ]);
});

test('a yearly request needs a real financial year such as 2026-27', () => {
  assert.deepEqual(buildExportRequest('SALES_YEARLY', { financialYear: '2026-27' }).body.filters, { financialYear: '2026-27' });
  assert.deepEqual(buildExportRequest('SALES_YEARLY', { financialYear: '2026-28' }).problems, ['FY_NOT_VALID']);
  assert.deepEqual(buildExportRequest('SALES_YEARLY', { financialYear: '' }).problems, ['FY_NOT_VALID']);
  assert.deepEqual(buildExportRequest('SALES_YEARLY', { financialYear: '2099-00' }).body.filters, { financialYear: '2099-00' });
  assert.deepEqual(buildExportRequest('LEDGER', {}).problems, ['TYPE_REQUIRED']);
});

test('financial year labels and the current year follow 1 April in Indian time', () => {
  assert.equal(financialYearLabel(2026), '2026-27');
  assert.equal(financialYearLabel(2099), '2099-00');
  assert.equal(currentFinancialStart(new Date('2026-12-13T10:00:00Z')), 2026);
  assert.equal(currentFinancialStart(new Date('2027-03-31T18:30:00Z')), 2027); // midnight: already 1 April in India
  assert.equal(currentFinancialStart(new Date('2027-03-31T18:00:00Z')), 2026);
  assert.deepEqual(lastYears(2026, 3), [2026, 2025, 2024]);
});

test('final states, safe file name and failure keys', () => {
  assert.deepEqual(['QUEUED', 'PROCESSING', 'READY', 'FAILED', 'EXPIRED'].map(isFinal), [false, false, true, true, true]);
  assert.equal(exportFileName({ id: 'aabbccddeeff001122334455', exportType: 'SALES_MONTHLY' }), 'KPF-sales-monthly-334455.xlsx');
  assert.equal(exportFailure(403, 'STEP_UP_CANCELLED'), 'cancelled');
  assert.equal(exportFailure(403, 'FORBIDDEN'), 'denied');
  assert.equal(exportFailure(409, 'EXPORT_LIMIT_REACHED'), 'limit');
  assert.equal(exportFailure(410), 'expired');
  assert.equal(exportFailure(404), 'gone');
  assert.equal(exportFailure(0), 'network');
  assert.equal(exportFailure(500), 'failed');
});
