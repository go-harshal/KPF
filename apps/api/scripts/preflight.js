// Checks deploy/.env before (or after) a deployment. On the server, from the deploy folder:
//   docker compose run --rm --no-deps api node apps/api/scripts/preflight.js
// Add  --send-to your-email-address  to also send one test message, and  --before-start  when the site is not running yet.
import { runPreflight } from '../src/ops/preflight.js';

const at = process.argv.indexOf('--send-to');
const sendTo = at >= 0 ? String(process.argv[at + 1] ?? '') : '';
if (at >= 0 && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(sendTo)) {
  console.error('Give an e-mail address after --send-to');
  process.exit(2);
}
process.exit((await runPreflight({ sendTo, beforeStart: process.argv.includes('--before-start') })) ? 0 : 1);
