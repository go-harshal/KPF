// Creates or updates validators and indexes. Safe to run repeatedly. Prints collection names only, never the URI.
import { loadEnv } from '../src/config/env.js';
import { connect } from '../src/db/client.js';
import { APP_ROLE, ensureAppRole } from '../src/db/app-role.js';
import { ensureCollections } from '../src/db/indexes.js';

const env = loadEnv();
// With the least-privilege setup (runbook) the application's own account cannot create collections, so this step has its own.
const { db, close } = await connect({ uri: process.env.MONGODB_MIGRATE_URI || env.mongodbUri, dbName: env.mongodbDb });
try {
  const names = await ensureCollections(db);
  console.log(`ensured ${names.length} collections: ${names.join(', ')}`);
  if (process.env.MONGODB_MIGRATE_URI) {
    // keeps the application's role complete after an update that adds collections; Atlas does not allow this from a connection
    try {
      const { roles } = await db.command({ rolesInfo: APP_ROLE });
      if (roles.length) console.log(`database role ${await ensureAppRole(db)}`);
    } catch (err) {
      console.log(`database role not updated from here (${err.codeName ?? err.code}); see the runbook`);
    }
  }
} finally {
  await close();
}
