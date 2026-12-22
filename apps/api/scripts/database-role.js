// The least-privilege database role of the application (src/db/app-role.js).
//   node apps/api/scripts/database-role.js            prints the Atlas command line that makes the role
//   node apps/api/scripts/database-role.js --apply    makes or updates it on a self-managed server (MONGODB_MIGRATE_URI, or MONGODB_URI)
// Making the database user and giving it this role is done by you, so that its password is never handled here (see the runbook).
import { parseArgs } from 'node:util';
import { loadEnv } from '../src/config/env.js';
import { connect } from '../src/db/client.js';
import { atlasCommand, ensureAppRole } from '../src/db/app-role.js';

const { values } = parseArgs({ options: { apply: { type: 'boolean', default: false } } });
if (!values.apply) console.log(atlasCommand(process.env.MONGODB_DB || 'kpf'));
else {
  const env = loadEnv();
  const { db, close } = await connect({ uri: process.env.MONGODB_MIGRATE_URI || env.mongodbUri, dbName: env.mongodbDb });
  try {
    console.log(`role ${await ensureAppRole(db)} on the database ${db.databaseName}`);
  } finally {
    await close();
  }
}
