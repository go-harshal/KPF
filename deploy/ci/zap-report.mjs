// Prints what the ZAP scans found and fails on anything rated medium or high that is not listed, with its reason, below.
import { readFileSync } from 'node:fs';

// ZAP rule id -> why it is not a fault here
const ACCEPTED = new Map([
  [
    '10202',
    'the forms are handled by script and change nothing if the browser posts one itself; signed-in changes go through /bff, which ' +
      'checks the request origin and a CSRF token (apps/web/lib/bff.js, tested in apps/web/test/bff.test.js)',
  ],
]);

let failures = 0;
for (const file of process.argv.slice(2)) {
  const report = JSON.parse(readFileSync(file, 'utf8'));
  const sites = report.site ?? [];
  if (!sites.length) throw new Error(`${file}: the scan reached no site`);
  console.log(`\n== ${file.split('/').pop()}`);
  for (const alert of sites.flatMap((s) => s.alerts ?? [])) {
    const risk = Number(alert.riskcode);
    const reason = ACCEPTED.get(alert.pluginid);
    console.log(`${alert.riskdesc} | ${alert.pluginid} ${alert.alert} | ${alert.count} place(s)${reason ? ` | accepted: ${reason}` : ''}`);
    if (risk >= 2)
      console.log(
        `    ${String(alert.otherinfo ?? '')
          .replace(/<[^>]*>/g, ' ')
          .slice(0, 600)}`,
      );
    for (const i of (alert.instances ?? []).slice(0, 3))
      console.log(`    ${i.method} ${i.uri} ${i.param ?? ''} ${(i.evidence ?? '').slice(0, 120)}`);
    if (risk >= 2 && !reason) failures += 1;
  }
}
if (failures) {
  console.log(`\n${failures} finding(s) rated medium or high`);
  process.exit(1);
}
console.log('\nno finding rated medium or high');
