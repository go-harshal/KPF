import { MongoClient } from 'mongodb';

export class DbError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'DbError';
    this.code = code;
  }
}

// A connection string can carry credentials. Never let one reach a log or an error message.
export function redactUri(text) {
  return String(text).replace(/(mongodb(?:\+srv)?:\/\/)[^@/\s]*@/gi, '$1***@');
}

// Multi-document transactions only work on a replica set (or a sharded cluster behind mongos).
export async function assertReplicaSet(db) {
  const hello = await db.admin().command({ hello: 1 });
  if (!hello.setName && hello.msg !== 'isdbgrid') {
    throw new DbError('DB_NOT_REPLICA_SET', 'MongoDB must run as a replica set; transactions are unavailable on a standalone server');
  }
}

export async function ping(db) {
  await db.command({ ping: 1 });
}

export async function connect({ uri, dbName, appName = 'kpf-api', maxPoolSize = 20 }) {
  if (!uri) throw new DbError('DB_NOT_CONFIGURED', 'MONGODB_URI is not set');
  const client = new MongoClient(uri, {
    appName,
    maxPoolSize,
    serverSelectionTimeoutMS: 5000,
    retryWrites: true,
    retryReads: true,
    readPreference: 'primary',
    readConcern: { level: 'majority' },
    writeConcern: { w: 'majority', journal: true },
  });
  try {
    await client.connect();
    const db = client.db(dbName);
    await assertReplicaSet(db);
    return { client, db, close: () => client.close() };
  } catch (err) {
    await client.close().catch(() => {});
    if (err instanceof DbError) throw err;
    throw new DbError('DB_CONNECT_FAILED', redactUri(err?.message ?? 'connection failed'));
  }
}
