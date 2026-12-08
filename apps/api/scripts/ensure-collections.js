// Creates or updates validators and indexes. Safe to run repeatedly. Prints collection names only, never the URI.
import { loadEnv } from '../src/config/env.js';
import { connect } from '../src/db/client.js';
import { ensureCollections } from '../src/db/indexes.js';

const env = loadEnv();
const { db, close } = await connect({ uri: env.mongodbUri, dbName: env.mongodbDb });
try {
  const names = await ensureCollections(db);
  console.log(`ensured ${names.length} collections: ${names.join(', ')}`);
} finally {
  await close();
}
