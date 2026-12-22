// Makes every signed-in session in the end-to-end database look an hour old, so that the next sensitive save has to ask for an
// authenticator code. Refuses any database whose name does not end in _e2e.
import { MongoClient } from 'mongodb';

const name = process.env.MONGODB_DB ?? '';
if (!name.endsWith('_e2e')) throw new Error('refusing to touch a database whose name does not end in _e2e');
const client = new MongoClient(process.env.MONGODB_URI);
await client.connect();
const hourAgo = new Date(Date.now() - 3_600_000);
const res = await client
  .db(name)
  .collection('authSessions')
  .updateMany({ revokedAt: null }, { $set: { recentAuthAt: hourAgo } });
console.log(res.matchedCount);
await client.close();
