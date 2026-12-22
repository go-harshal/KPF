// Puts a copy made by backup-database.js into an EMPTY database (set MONGODB_DB to a new name):
//   node apps/api/scripts/restore-database.js --from /path/to/folder          checks the copy and says what would happen
//   node apps/api/scripts/restore-database.js --from /path/to/folder --yes    restores it
import { parseArgs } from 'node:util';
import { loadEnv } from '../src/config/env.js';
import { connect } from '../src/db/client.js';
import { checkCopy, restoreDatabase } from '../src/ops/database-copy.js';

const { values } = parseArgs({ options: { from: { type: 'string' }, yes: { type: 'boolean', default: false } } });
if (!values.from) {
  console.error('Usage: restore-database.js --from <folder> [--yes]');
  process.exit(2);
}
try {
  const manifest = await checkCopy(values.from);
  const rows = manifest.collections.reduce((n, c) => n + c.count, 0);
  console.log(`copy is complete: ${manifest.collections.length} collections, ${rows} rows, as at ${manifest.takenAt}`);
  if (!values.yes) console.log('nothing was changed. Add --yes to restore into an empty database.');
  else {
    const env = loadEnv();
    const { db, close } = await connect({ uri: process.env.MONGODB_MIGRATE_URI || env.mongodbUri, dbName: env.mongodbDb });
    try {
      await restoreDatabase({ db, dir: values.from });
      console.log(`restored into the database ${db.databaseName}`);
    } finally {
      await close();
    }
  }
} catch (err) {
  console.error(`restore failed: ${err.code ?? ''} ${err.message}`);
  process.exitCode = 1;
}
