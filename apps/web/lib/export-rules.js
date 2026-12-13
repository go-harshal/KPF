// Excel exports (data centre, A24): which sales report, which period, and what to send. Only the two built report types are offered;
// the API refuses the others (EXPORT_TYPE_NOT_AVAILABLE). The server checks every value again.
export const EXPORT_TYPES = ['SALES_MONTHLY', 'SALES_YEARLY'];
export const CUSTOMER_TYPES = ['TRADER', 'RESTAURANT', 'SHOP_OWNER', 'CUSTOMER'];
const FINAL = ['READY', 'FAILED', 'EXPIRED'];

export const isFinal = (status) => FINAL.includes(status);

/** "2026-27" for the financial year that starts in April of `startYear`. */
export const financialYearLabel = (startYear) => `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;

/** The financial year (start year) that `now` falls in, in Indian time. The year starts on 1 April. */
export function currentFinancialStart(now) {
  const t = new Date(now.getTime() + 330 * 60 * 1000);
  return t.getUTCMonth() + 1 >= 4 ? t.getUTCFullYear() : t.getUTCFullYear() - 1;
}

/** Choices for the period lists: the last `count` years, newest first. */
export const lastYears = (endYear, count = 6) => Array.from({ length: count }, (_, i) => endYear - i);

/** { body, problems }; a problem is a code the page turns into words. */
export function buildExportRequest(exportType, { year, month, financialYear, customerType }) {
  const problems = [];
  const filters = {};
  if (!EXPORT_TYPES.includes(exportType)) problems.push('TYPE_REQUIRED');
  else if (exportType === 'SALES_MONTHLY') {
    if (!/^\d{4}$/.test(String(year ?? '')) || Number(year) < 2000 || Number(year) > 2100) problems.push('YEAR_NOT_VALID');
    else filters.year = String(Number(year));
    if (!/^\d{1,2}$/.test(String(month ?? '')) || Number(month) < 1 || Number(month) > 12) problems.push('MONTH_NOT_VALID');
    else filters.month = String(Number(month));
  } else {
    const m = /^(\d{4})-(\d{2})$/.exec(String(financialYear ?? ''));
    if (!m || Number(m[2]) !== (Number(m[1]) + 1) % 100 || Number(m[1]) < 2000 || Number(m[1]) > 2100) problems.push('FY_NOT_VALID');
    else filters.financialYear = m[0];
  }
  if (customerType) {
    if (!CUSTOMER_TYPES.includes(customerType)) problems.push('CUSTOMER_TYPE_NOT_VALID');
    else filters.customerType = customerType;
  }
  return problems.length ? { body: null, problems } : { body: { exportType, filters, format: 'XLSX', watermark: true }, problems: [] };
}

/** A safe file name for the download, built here and never from the server's text. */
export const exportFileName = (job) =>
  `KPF-${String(job.exportType)
    .toLowerCase()
    .replace(/[^a-z]+/g, '-')}-${String(job.id).slice(-6)}.xlsx`;

/** The text key for a failed export call. */
export function exportFailure(status, code) {
  if (status === 0) return 'network';
  if (status === 403) return code === 'STEP_UP_CANCELLED' ? 'cancelled' : 'denied';
  if (status === 404) return 'gone';
  if (status === 409) return code === 'EXPORT_LIMIT_REACHED' ? 'limit' : 'conflict';
  if (status === 410) return 'expired';
  if (status === 422) return 'invalid';
  if (status === 429) return 'slow';
  return 'failed';
}
