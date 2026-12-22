// Operator check of the malware scanner (UPLOAD_SCANNER=clamd): asks the real ClamAV daemon to judge a clean file, a large clean
// file and the industry's harmless test string, through the same code uploads use. Uses CLAMD_HOST and CLAMD_PORT. Exit code 0 only
// when all three answers are right. The first start of the daemon downloads its signatures, which takes some minutes.
//   On the server: docker compose exec api node apps/api/scripts/check-scanner.js
import { createScanner } from '../src/uploads/scanner.js';

const host = (process.env.CLAMD_HOST ?? '127.0.0.1').trim();
const port = Number(process.env.CLAMD_PORT ?? '3310');
const scanner = createScanner({ mode: 'clamd', host, port, timeoutMs: 60000 });
// the EICAR test string, written in two parts so that this file is not itself reported
const testString = ['X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD', '-ANTIVIRUS-TEST-FILE!$H+H*'].join('');
const cases = [
  ['a small clean file', Buffer.from('hello, this is an ordinary file'), 'CLEAN'],
  ['a 20 MB clean file', Buffer.alloc(20 * 1024 * 1024, 7), 'CLEAN'],
  ['the harmless virus test string', Buffer.from(testString, 'latin1'), 'INFECTED'],
];

let failed = 0;
for (const [name, bytes, expected] of cases) {
  let got;
  try {
    got = (await scanner.scan(bytes)).result;
  } catch (err) {
    got = err.code ?? 'ERROR';
  }
  if (got !== expected) failed += 1;
  console.log(`${got === expected ? 'ok  ' : 'FAIL'} ${name}: expected ${expected}, got ${got}`);
}
console.log(failed ? `${failed} check(s) failed (daemon at ${host}:${port})` : 'The scanner works.');
process.exit(failed ? 1 : 0);
