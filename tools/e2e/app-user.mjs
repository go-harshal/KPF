// Least-privilege run of the journey: makes the application's database role (apps/api/src/db/app-role.js) and a throwaway user with
// it on the end-to-end database, and prints the connection string the API and worker are to use. The password is made here, for this
// run only. Needs MONGODB_URI to be an account that may manage users.
import { randomBytes } from 'node:crypto';
import { MongoClient } from 'mongodb';
import { APP_ROLE, APPEND_ONLY, ensureAppRole } from '../../apps/api/src/db/app-role.js';

const name = process.env.MONGODB_DB ?? '';
if (!name.endsWith('_e2e')) throw new Error('only for a database whose name ends in _e2e');
const client = new MongoClient(process.env.MONGODB_URI);
await client.connect();
const db = client.db(name);
await ensureAppRole(db);
const password = randomBytes(24).toString('hex');
await db.command({ dropUser: 'kpf_app_e2e' }).catch(() => {});
await db.command({ createUser: 'kpf_app_e2e', pwd: password, roles: [APP_ROLE] });
await client.close();
const uri = new URL(process.env.MONGODB_URI);
uri.username = 'kpf_app_e2e';
uri.password = password;
uri.searchParams.set('authSource', name);

// prove the point before the journey: this account may not rewrite or remove evidence, and may do ordinary work
const app = new MongoClient(uri.href);
await app.connect();
for (const collection of APPEND_ONLY) {
  for (const attempt of [(c) => c.updateOne({}, { $set: { x: 1 } }), (c) => c.deleteOne({})]) {
    const code = await attempt(app.db(name).collection(collection)).then(
      () => 'allowed',
      (err) => err.codeName,
    );
    if (code !== 'Unauthorized') throw new Error(`${collection}: a change was not refused (${code})`);
  }
}
await app.db(name).collection('carts').deleteOne({ _id: 'nothing' });
await app.close();
console.error(`database role: changes to ${APPEND_ONLY.length} evidence collections are refused`);
console.log(uri.href);
