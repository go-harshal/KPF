// Pre-deployment check of the settings in deploy/.env (D-0329): reads them, then tries the database, the e-mail login, the folder
// for uploaded files and the file scanner, without starting the site. It never prints a connection string, password or secret.
import crypto from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { loadEnv } from '../config/env.js';
import { connect } from '../db/client.js';
import { NOTIFICATION_CONFIG } from '../db/notification-config.js';
import { createSmtpTransport } from '../email/smtp-transport.js';
import { createScanner } from '../uploads/scanner.js';

const code = (err) => String(err?.codeName ?? err?.code ?? err?.name ?? 'FAILED').slice(0, 40);

async function database(env) {
  const { db, close } = await connect({ uri: env.mongodbUri, dbName: env.mongodbDb, appName: 'kpf-preflight' });
  try {
    await db.command({ ping: 1 });
    const routing = await db.collection(NOTIFICATION_CONFIG).findOne({ _id: 'ROUTING' }, { projection: { routes: 1 } });
    return { noticesOn: Boolean(routing?.routes?.some((r) => r.enabled)) };
  } finally {
    await close();
  }
}
async function storage(env) {
  await mkdir(env.assetStorageDir, { recursive: true });
  const probe = path.join(env.assetStorageDir, `.preflight-${crypto.randomBytes(6).toString('hex')}`);
  await writeFile(probe, 'ok', { flag: 'wx' });
  try {
    await readFile(probe);
  } finally {
    await unlink(probe);
  }
}
async function mail(env, sendTo) {
  const transport = createSmtpTransport({ ...env.smtp, from: env.emailFromAddress });
  try {
    const checked = await transport.verify();
    if (!checked.ok) throw Object.assign(new Error('refused'), { code: checked.code });
    if (sendTo)
      await transport.send({
        to: sendTo,
        subject: 'Kunal Poultry Farms: test message',
        text: 'This message was sent by the pre-deployment check. If you received it, e-mail sending works.',
      });
  } finally {
    transport.close();
  }
}
async function scanner(env) {
  const { host, port } = env.uploadScanner;
  const answer = await createScanner({ mode: 'clamd', host, port, timeoutMs: 15000 }).scan(Buffer.from('preflight'));
  if (answer.result !== 'CLEAN') throw Object.assign(new Error('unexpected'), { code: answer.result });
}

/**
 * Runs every check and reports each on one line. Returns true when nothing failed. `checks` is replaced in tests.
 * `beforeStart`: the file scanner is started by the site itself, so before the first start its silence is a note, not a failure.
 */
export async function runPreflight({ source = process.env, sendTo = '', beforeStart = false, print = console.log, checks = {} } = {}) {
  const run = { database, storage, mail, scanner, ...checks };
  let env;
  try {
    env = loadEnv(source);
  } catch (err) {
    print(err.message);
    return false;
  }
  print('ok    settings are complete and well formed');
  let failed = 0;
  const check = async (what, help, work, { noteOnly = false } = {}) => {
    try {
      await work();
      print(`ok    ${what}`);
    } catch (err) {
      if (!noteOnly) failed += 1;
      print(`${noteOnly ? 'note ' : 'FAIL '} ${what} (${code(err)}). ${help}`);
    }
  };
  let found;
  await check('database: connected, a replica set', 'Check MONGODB_URI, its password and the server address allowed there.', async () => {
    found = await run.database(env);
  });
  await check('folder for uploaded files can be written', 'Check the assets volume.', () => run.storage(env));
  if (env.emailTransport === 'smtp')
    await check(
      sendTo ? 'e-mail: login accepted and a test message sent' : 'e-mail: login accepted',
      'Check the SMTP_ lines and EMAIL_FROM_ADDRESS.',
      () => run.mail(env, sendTo),
    );
  if (env.uploadScanner.mode === 'clamd')
    await check(
      'file scanner answers',
      'Expected before the first start and for some minutes after it, while it downloads its signatures.',
      () => run.scanner(env),
      { noteOnly: beforeStart },
    );
  else print('note  uploaded files are not scanned (UPLOAD_SCANNER=none)');
  if (!String(source.KPF_CONTACT_EMAIL ?? '').trim())
    print('note  KPF_CONTACT_EMAIL is empty: the account-deletion page shows no address (app stores expect one)');
  if (found?.noticesOn === false)
    print('note  no customer notices are switched on: after the first sign-in, use the button on the Notifications page');
  if (!env.razorpay.keyId) print('note  online payment is off: the RAZORPAY_ lines are empty');
  print(failed ? `${failed} check(s) failed.` : 'Ready: nothing failed.');
  return failed === 0;
}
