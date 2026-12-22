// Takes a copy of the database into a new folder:  node apps/api/scripts/backup-database.js --out /path/to/folder
// The copy holds personal data and password hashes: keep it private and encrypted. Never prints the connection string.
import { parseArgs } from 'node:util';
import { loadEnv } from '../src/config/env.js';
import { connect } from '../src/db/client.js';
import { backupDatabase } from '../src/ops/database-copy.js';

const { values } = parseArgs({ options: { out: { type: 'string' } } });
if (!values.out) {
  console.error('Usage: backup-database.js --out <new folder>');
  process.exit(2);
}
const env = loadEnv();
const { client, db, close } = await connect({ uri: env.mongodbUri, dbName: env.mongodbDb });
try {
  const manifest = await backupDatabase({ client, db, dir: values.out });
  const rows = manifest.collections.reduce((n, c) => n + c.count, 0);
  console.log(`copied ${manifest.collections.length} collections, ${rows} rows, as at ${manifest.takenAt}, into ${values.out}`);
} catch (err) {
  console.error(`backup failed: ${err.code ?? ''} ${err.message}`);
  process.exitCode = 1;
} finally {
  await close();
}
