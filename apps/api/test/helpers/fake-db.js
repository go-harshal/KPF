// A very small in-memory stand-in for the parts of a MongoDB collection that the upload service uses, so its rules can be tested
// without a database. It is a TEST AID with a narrow promise: equality, null (missing or null), $in, $ne, $gt, $gte, $lt, $lte and
// $or in filters; $set in updates; whole-document returns like driver 6. It does NOT model indexes, validators or transactions.
// The real behaviour is proven by the database suites that run in CI (assets.integration.test.js).
const same = (a, b) => {
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  if (a !== null && b !== null && typeof a === 'object' && typeof b === 'object' && typeof a.toHexString === 'function')
    return String(a) === String(b);
  return a === b;
};
const num = (v) => (v instanceof Date ? v.getTime() : v);

function condition(value, spec) {
  if (spec === null) return value === null || value === undefined;
  if (spec !== null && typeof spec === 'object' && !(spec instanceof Date) && typeof spec.toHexString !== 'function') {
    return Object.entries(spec).every(([op, arg]) => {
      if (op === '$in') return arg.some((x) => same(x, value));
      if (op === '$ne') return !same(arg, value === undefined ? null : value);
      if (value === null || value === undefined) return false;
      if (op === '$gt') return num(value) > num(arg);
      if (op === '$gte') return num(value) >= num(arg);
      if (op === '$lt') return num(value) < num(arg);
      if (op === '$lte') return num(value) <= num(arg);
      throw new Error(`fake-db does not support ${op}`);
    });
  }
  return same(value, spec);
}

export function matches(doc, filter) {
  return Object.entries(filter).every(([key, spec]) => {
    if (key === '$or') return spec.some((f) => matches(doc, f));
    return condition(doc[key], spec);
  });
}

export function createFakeCollection() {
  const rows = [];
  const apply = (doc, update) => {
    for (const [op, fields] of Object.entries(update)) {
      if (op !== '$set') throw new Error(`fake-db does not support ${op}`);
      Object.assign(doc, fields);
    }
  };
  return {
    rows,
    async insertOne(doc) {
      rows.push({ ...doc });
      return { insertedId: doc._id };
    },
    async findOne(filter) {
      const r = rows.find((d) => matches(d, filter));
      return r ? { ...r } : null;
    },
    find(filter, { projection, limit } = {}) {
      let out = rows.filter((d) => matches(d, filter)).map((d) => ({ ...d }));
      if (limit) out = out.slice(0, limit);
      if (projection)
        out = out.map((d) =>
          Object.fromEntries(
            Object.keys(projection)
              .filter((k) => k in d)
              .map((k) => [k, d[k]]),
          ),
        );
      return { toArray: async () => out };
    },
    async findOneAndUpdate(filter, update, { returnDocument = 'before' } = {}) {
      const r = rows.find((d) => matches(d, filter));
      if (!r) return null;
      const before = { ...r };
      apply(r, update);
      return returnDocument === 'after' ? { ...r } : before;
    },
    async updateOne(filter, update) {
      const r = rows.find((d) => matches(d, filter));
      if (r) apply(r, update);
      return { matchedCount: r ? 1 : 0, modifiedCount: r ? 1 : 0 };
    },
    async countDocuments(filter = {}) {
      return rows.filter((d) => matches(d, filter)).length;
    },
  };
}

export function createFakeDb() {
  const collections = new Map();
  return {
    collection(name) {
      if (!collections.has(name)) collections.set(name, createFakeCollection());
      return collections.get(name);
    },
  };
}

// Stands in for the driver client: a "transaction" just runs the work.
export const fakeClient = { startSession: () => ({ withTransaction: async (work) => work({}), endSession: async () => {} }) };
