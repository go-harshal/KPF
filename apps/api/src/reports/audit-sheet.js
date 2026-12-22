// The audit log as an Excel sheet (PRD 19.2; D-0248). Super Admin only. Values that identify a person or a payment are masked by the
// name of the field that holds them; nothing is changed in the log itself.
import { buildXlsx } from './xlsx.js';

const CELL_LIMIT = 30000; // Excel refuses a cell over 32,767 characters
const lastFour = (v) => `••••${String(v).slice(-4)}`;
const MASKS = [
  [/mobile|phone/i, lastFour],
  [/email/i, (v) => String(v).replace(/^(.)[^@]*(@.*)?$/, (_, a, b) => `${a}•••${b ?? ''}`)],
  [/gstin|bank|transaction|accountnumber|utr/i, lastFour],
  [/password|token|secret|otp|recoverycode/i, () => '[hidden]'],
];

export function maskValues(value, key = '') {
  if (value === null || value === undefined) return value ?? null;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map((x) => maskValues(x, key));
  // Database ids and other value objects have their own text form.
  if (typeof value === 'object') {
    if (Object.getPrototypeOf(value) !== Object.prototype) return maskValues(String(value), key);
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, maskValues(v, k)]));
  }
  if (typeof value !== 'string' && typeof value !== 'number') return value;
  const mask = MASKS.find(([re]) => re.test(key));
  return mask ? mask[1](value) : value;
}

const INDIA = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'Asia/Kolkata', hour12: false });
const json = (v) => (v ? JSON.stringify(maskValues(v)).slice(0, CELL_LIMIT) : '');

export function auditWorkbook({ events, banner, footer, maskIp }) {
  const bold = (v) => ({ v, bold: true });
  const head = [
    'Time (India)',
    'Time (UTC)',
    'Person',
    'Username',
    'Person id',
    'Role',
    'Module',
    'Action',
    'Record type',
    'Record id',
    'Reason',
    'Before',
    'After',
    'Address (masked)',
    'Browser or app',
    'Request id',
  ];
  const rows = events.map((e) => [
    INDIA.format(e.createdAt),
    e.createdAt.toISOString(),
    e.actorName ?? '',
    e.actorUsername ?? '',
    e.actorUserId ?? '',
    e.actorRole,
    e.module,
    e.action,
    e.targetType ?? '',
    e.targetId ?? '',
    e.reason ?? '',
    json(e.before),
    json(e.after),
    maskIp(e.ip) ?? '',
    e.userAgent ?? '',
    e.requestId ?? '',
  ]);
  return buildXlsx(
    [
      {
        name: 'Audit log',
        widths: [22, 24, 24, 30, 26, 18, 14, 28, 14, 26, 30, 50, 50, 16, 40, 38],
        rows: [[bold(banner)], [], head.map(bold), ...rows],
      },
    ],
    { title: 'Audit log', header: 'CONFIDENTIAL - Kunal Poultry Farms', footer },
  );
}
