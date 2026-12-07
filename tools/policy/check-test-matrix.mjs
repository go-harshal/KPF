import fs from 'node:fs';
import path from 'node:path';
const STATUS = new Set(['PASS', 'FAIL', 'NOT RUN', 'BLOCKED']);
export function parseCsv(t) {
  t = t.replace(/^\uFEFF/, '');
  const rows = [];
  let r = [],
    c = '',
    q = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) {
      if (ch === '"') {
        if (t[i + 1] === '"') {
          c += '"';
          i++;
        } else q = false;
      } else c += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') {
      r.push(c);
      c = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && t[i + 1] === '\n') i++;
      r.push(c);
      c = '';
      if (r.length > 1 || r[0] !== '') rows.push(r);
      r = [];
    } else c += ch;
  }
  if (c !== '' || r.length) {
    r.push(c);
    rows.push(r);
  }
  return rows;
}
export function check(csvText, baseDir = '.') {
  const errs = [],
    rows = parseCsv(csvText),
    h = rows.shift() || [];
  const ix = (n) => h.indexOf(n);
  for (const n of ['test_id', 'status', 'evidence_path']) if (ix(n) < 0) errs.push(`missing column ${n}`);
  if (errs.length) return { errs, rows: 0, tally: {} };
  const seen = new Set(),
    tally = {};
  for (const r of rows) {
    const id = r[ix('test_id')],
      st = r[ix('status')],
      ev = r[ix('evidence_path')] || '';
    tally[st] = (tally[st] || 0) + 1;
    if (!STATUS.has(st)) errs.push(`${id}: invalid status "${st}"`);
    if (st === 'PASS' && !ev) errs.push(`${id}: PASS without evidence_path`);
    if (ev && ev.startsWith('evidence/') && !fs.existsSync(path.join(baseDir, ev))) errs.push(`${id}: evidence file missing: ${ev}`);
    if (seen.has(id)) errs.push(`duplicate test_id ${id}`);
    seen.add(id);
  }
  return { errs, rows: rows.length, tally };
}
if (import.meta.url === `file://${process.argv[1]}`) {
  const { errs, rows, tally } = check(fs.readFileSync('06_project_governance/TEST_MATRIX.csv', 'utf8'));
  console.log(
    `rows=${rows} ` +
      Object.entries(tally)
        .map(([k, v]) => `${k} ${v}`)
        .join(', '),
  );
  if (errs.length) {
    errs.forEach((e) => console.error('FAIL: ' + e));
    process.exit(1);
  }
  console.log('PASS: test matrix gate');
}
