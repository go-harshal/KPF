// Worker process: sends queued email and purges unverified registrations. Run: npm run -w apps/api worker
import { loadEnv } from '../config/env.js';
import { connect } from '../db/client.js';
import { ensureCollections } from '../db/indexes.js';
import { createCaptureTransport } from '../email/outbox.js';
import { purgeUnverifiedRegistrations, sendQueuedEmails } from './jobs.js';

const env = loadEnv();
const log = (level, o) => process.stderr.write(JSON.stringify({ level, time: new Date().toISOString(), ...o }) + '\n');

// SES is NOT BUILT. It needs an AWS account, a verified sending domain and production sending access. Until the owner provides
// those, staging and production cannot send email, and this process says so instead of pretending.
if (env.emailTransport !== 'capture') {
  log('error', { message: 'EMAIL_TRANSPORT=ses is not implemented yet; the worker will not start' });
  process.exit(1);
}
if (env.nodeEnv !== 'development' && env.nodeEnv !== 'test') {
  log('error', { message: 'the capture email transport only keeps messages in memory and is for development and test only' });
  process.exit(1);
}
const transport = createCaptureTransport();
const { db, close } = await connect({ uri: env.mongodbUri, dbName: env.mongodbDb, appName: 'kpf-worker' });
await ensureCollections(db);

const running = new Set();
const every = (ms, name, job) =>
  setInterval(async () => {
    if (running.has(name)) return; // never overlap two runs of the same job in this process
    running.add(name);
    try {
      const result = await job();
      if (Object.values(result).some((n) => n > 0)) log('info', { message: `${name} job ran`, ...result });
    } catch (err) {
      log('error', { message: `${name} job failed`, code: err?.code ?? err?.name });
    } finally {
      running.delete(name);
    }
  }, ms);

const timers = [
  every(15_000, 'email', () => sendQueuedEmails({ db, transport })),
  every(60 * 60 * 1000, 'purge', () => purgeUnverifiedRegistrations({ db, days: env.unverifiedRegistrationPurgeDays })),
];
log('info', { message: 'worker started', purgeDays: env.unverifiedRegistrationPurgeDays });
purgeUnverifiedRegistrations({ db, days: env.unverifiedRegistrationPurgeDays }).catch((err) =>
  log('error', { message: 'purge failed', code: err?.code }),
);
for (const sig of ['SIGTERM', 'SIGINT'])
  process.on(sig, async () => {
    timers.forEach(clearInterval);
    await close();
    process.exit(0);
  });
