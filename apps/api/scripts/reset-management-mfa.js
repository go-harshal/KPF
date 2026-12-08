// Run by an operator who already has access to the database. The ONLY way to reset the Super Admin's own authenticator (the web
// operation refuses a self-reset on purpose), and a fallback for any other management user.
//   MONGODB_URI=... node apps/api/scripts/reset-management-mfa.js --email <address> --reason "<why>" --operator "<your name>"        (dry run)
//   MONGODB_URI=... node apps/api/scripts/reset-management-mfa.js --email <address> --reason "<why>" --operator "<your name>" --yes  (does it)
// Without --yes nothing changes: it only says what it found. With --yes it removes the user's authenticator and recovery codes,
// ends every session of that user, and writes an audit event naming the operator and the reason. The password is NOT changed or
// bypassed: at the next sign-in the person still needs the password, then sets up a new authenticator. Prints no secret.
import { loadEnv } from '../src/config/env.js';
import { connect } from '../src/db/client.js';
import { createLogger } from '../src/logging/logger.js';
import { createMfaResetService } from '../src/services/mfa-reset-service.js';

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}
const flag = (name) => process.argv.includes(`--${name}`);

const email = arg('email');
const reason = arg('reason');
const operator = arg('operator');
if (!email || !reason || !operator) {
  console.error('usage: reset-management-mfa.js --email <address> --reason "<why>" --operator "<your name>" [--yes]');
  process.exit(2);
}
const config = loadEnv();
const { client, db, close } = await connect({ uri: config.mongodbUri, dbName: config.mongodbDb, appName: 'kpf-mfa-reset' });
try {
  const service = createMfaResetService({ client, db, log: createLogger({ service: 'kpf-ops' }) });
  const result = await service.resetByOperator({ email, reason, operator, dryRun: !flag('yes') });
  if (!result.mfaEnrolled) console.log('This user has not set up two-step verification; there is nothing to reset.');
  else if (!result.changed)
    console.log(`Dry run: ${result.role} ${result.userId} has two-step verification set up. Add --yes to reset it.`);
  else
    console.log(
      `Done: two-step verification reset and all sessions ended for ${result.role} ${result.userId}. They must set it up again at the next sign-in.`,
    );
} catch (err) {
  console.error(`Not done: ${err?.code ?? ''} ${err?.message ?? err}`.trim());
  process.exitCode = 1;
} finally {
  await close();
}
