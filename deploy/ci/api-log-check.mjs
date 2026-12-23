// Reads the API's log of the attack scan (standard input). Fails on any server error, and if the signed-in scan did not in fact reach
// the signed-in operations.
import { createInterface } from 'node:readline';

const errors = new Map(); // "operation status" -> how often
const reached = new Set();
let requests = 0;
let signedIn = 0;
const details = [];
for await (const line of createInterface({ input: process.stdin })) {
  let e;
  try {
    e = JSON.parse(line);
  } catch {
    continue;
  }
  if (e.level === 'error' && details.length < 20) details.push(line.slice(0, 600));
  if (!e.operationId || !e.status) continue;
  requests += 1;
  if (e.actorRole === 'SUPER_ADMIN') {
    signedIn += 1;
    if (e.operationId !== 'unmatched') reached.add(e.operationId);
  }
  if (e.status === 500) errors.set(e.operationId, (errors.get(e.operationId) ?? 0) + 1);
}

console.log(`\n== API log: ${requests} requests, ${signedIn} signed in, reaching ${reached.size} operations`);
for (const [operation, count] of errors) console.log(`server error 500: ${operation} x${count}`);
if (errors.size) console.log(details.join('\n'));
if (reached.size < 100) console.log('the signed-in scan reached fewer than 100 operations');
process.exit(errors.size || reached.size < 100 ? 1 : 0);
