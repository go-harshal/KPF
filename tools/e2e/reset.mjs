// Empties the end-to-end database. Refuses any database whose name does not end in _e2e.
import { MongoClient } from 'mongodb';

const name = process.env.MONGODB_DB ?? '';
if (!name.endsWith('_e2e')) throw new Error('refusing to drop a database whose name does not end in _e2e');
const client = new MongoClient(process.env.MONGODB_URI);
await client.connect();
await client.db(name).dropDatabase();
await client.close();
