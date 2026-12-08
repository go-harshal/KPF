// Run by an operator who already has access to the database, to start the one-time claim of the Super Admin account.
//   MONGODB_URI=... node apps/api/scripts/create-bootstrap-claim.js --email owner@their-domain --name "Full Name"
// Prints the setup token ONCE. Hand it to the Super Admin out of band (in person, or a channel the owner trusts). It is not
// stored in clear, not logged, expires (BOOTSTRAP_CLAIM_TTL_SECONDS, default 1 hour), and works once.
import { loadEnv } from '../src/config/env.js';
import { connect } from '../src/db/client.js';
import { createBootstrapClaim } from '../src/services/bootstrap-service.js';

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

const config = loadEnv();
const email = arg('email');
const fullName = arg('name');
if (!email || !fullName) {
  console.error('usage: create-bootstrap-claim.js --email <address> --name "<full name>"');
  process.exit(2);
}
const { db, close } = await connect({ uri: config.mongodbUri, dbName: config.mongodbDb, appName: 'kpf-bootstrap' });
try {
  const { token, expiresAt } = await createBootstrapClaim({ db, config, email, fullName });
  console.log(`Setup token (shown once, give it to the Super Admin): ${token}`);
  console.log(`Expires at: ${expiresAt.toISOString()}`);
} finally {
  await close();
}
