// Loaded before every API test file (npm test uses --import): every response any test receives is compared with the contract,
// and a file that saw a mismatch fails. The files below send wrong bodies or records on purpose: the router test, the checker test and
// the access sweep (which reads stand-in records that hold only an owner).
import { testHooks } from '../../src/app.js';
import { createConformanceMiddleware } from '../../src/http/response-conformance.js';

const API_TEST = /apps[\\/]api[\\/]test[\\/].+\.test\.js$/;
const DELIBERATE = /(operation-router|response-conformance|access-sweep\.integration)\.test\.js$/;

if (process.argv.some((a) => API_TEST.test(a) && !DELIBERATE.test(a))) {
  const { middleware, violations } = createConformanceMiddleware();
  testHooks.responseCheck = middleware;
  process.on('exit', () => {
    if (violations.length === 0) return;
    const seen = new Set(violations.map((v) => `${v.operationId} ${v.status} ${v.kind} ${JSON.stringify(v.detail)}`));
    console.error(`Responses that do not match the contract:\n${[...seen].join('\n')}`);
    process.exitCode = 1;
  });
}
