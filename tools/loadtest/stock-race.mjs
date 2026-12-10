// Load test for the stock race (D-0140). Needs a real MongoDB replica set; it never touches production.
//   MONGODB_URI=mongodb://... node tools/loadtest/stock-race.mjs [--buyers 200] [--stock 50] [--rounds 3]
// It creates a throwaway database (kpf_loadtest_*), drops it afterwards, and exits 0 only if every invariant holds:
//   1. exactly `stock` single-unit orders succeed, the rest fail with INSUFFICIENT_STOCK (never a 500-style error);
//   2. the balance ends at 0 and never goes negative;
//   3. there is exactly one SALE_ISSUE movement per successful order (no double deduction);
//   4. the movement ledger adds up to the balance (opening - sum of sales = on hand);
//   5. retrying every successful order again changes nothing (idempotent);
//   6. two-line orders taking the same two products in opposite order all finish (no deadlock or lost update).
// It calls the inventory service's deductSale directly, inside runInTransaction, as checkout does.
import crypto from 'node:crypto';
import { ObjectId, Long } from 'mongodb';
import { connect } from '../../apps/api/src/db/client.js';
import { ensureCollections } from '../../apps/api/src/db/indexes.js';
import { runInTransaction } from '../../apps/api/src/db/transaction.js';
import { createInventoryService } from '../../apps/api/src/services/inventory-service.js';
import { INVENTORY_BALANCES, INVENTORY_MOVEMENTS, LOCATION_CODE } from '../../apps/api/src/db/inventory.js';

const arg = (name, dflt) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? Number(process.argv[i + 1]) : dflt;
};
const BUYERS = arg('buyers', 200);
const STOCK = arg('stock', 50);
const ROUNDS = arg('rounds', 3);
const UNIT = 1_000_000n;

const uri = process.env.MONGODB_URI;
if (!uri) {
  console.error('MONGODB_URI is not set; this load test needs a MongoDB replica set.');
  process.exit(2);
}
if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to run with NODE_ENV=production.');
  process.exit(2);
}
if (!Number.isInteger(BUYERS) || !Number.isInteger(STOCK) || BUYERS < 1 || STOCK < 1 || BUYERS <= STOCK) {
  console.error('--buyers must be an integer greater than --stock, and both must be positive integers.');
  process.exit(2);
}

const failures = [];
const check = (ok, message) => {
  if (!ok) failures.push(message);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${message}`);
};

const dbName = `kpf_loadtest_${crypto.randomBytes(6).toString('hex')}`;
const ctx = await connect({ uri, dbName, appName: 'kpf-loadtest-stock' });
try {
  await ensureCollections(ctx.db);
  const svc = createInventoryService({ client: ctx.client, db: ctx.db });
  const balances = ctx.db.collection(INVENTORY_BALANCES);
  const movements = ctx.db.collection(INVENTORY_MOVEMENTS);

  async function seed(productId, units) {
    await balances.insertOne({
      locationCode: LOCATION_CODE,
      productId,
      variantId: null,
      unitCode: 'TRAY',
      onHandMicro: Long.fromBigInt(BigInt(units) * UNIT),
      version: 1,
      updatedAt: new Date(),
    });
  }
  const onHand = async (productId) =>
    BigInt((await balances.findOne({ locationCode: LOCATION_CODE, productId, variantId: null })).onHandMicro.toString());
  const sell = (lines, orderId) =>
    runInTransaction(ctx.client, (session) =>
      svc.deductSale(session, {
        lines: lines.map(([productId, qty]) => ({ productId, variantId: null, quantityMicro: BigInt(qty) * UNIT })),
        referenceType: 'ORDER',
        referenceId: orderId,
        requestId: 'loadtest',
        postedAt: new Date(),
      }),
    ).then(
      () => 'ok',
      (e) => e.code ?? `ERROR:${e.message}`,
    );

  for (let round = 1; round <= ROUNDS; round++) {
    const tag = `round ${round}`;
    const product = new ObjectId();
    await seed(product, STOCK);
    const t0 = Date.now();
    const orderIds = Array.from({ length: BUYERS }, (_, i) => `r${round}-order-${i}`);
    const results = await Promise.all(orderIds.map((id) => sell([[product, 1]], id)));
    const ms = Date.now() - t0;
    const ok = orderIds.filter((_, i) => results[i] === 'ok');
    const short = results.filter((r) => r === 'INSUFFICIENT_STOCK').length;
    const other = results.filter((r) => r !== 'ok' && r !== 'INSUFFICIENT_STOCK');
    console.log(`${tag}: ${BUYERS} buyers for ${STOCK} units took ${ms} ms`);
    check(ok.length === STOCK, `${tag}: exactly ${STOCK} orders succeeded (got ${ok.length})`);
    check(short === BUYERS - STOCK, `${tag}: the other ${BUYERS - STOCK} were refused with INSUFFICIENT_STOCK (got ${short})`);
    check(other.length === 0, `${tag}: no other outcome (got ${JSON.stringify([...new Set(other)])})`);
    check((await onHand(product)) === 0n, `${tag}: balance ended at 0`);
    const rows = await movements.find({ productId: product, movementType: 'SALE_ISSUE' }).toArray();
    check(rows.length === ok.length, `${tag}: one SALE_ISSUE movement per successful order (${rows.length} for ${ok.length})`);
    check(new Set(rows.map((r) => r.referenceId)).size === rows.length, `${tag}: no order has two movements`);
    check(
      rows.every((r) => BigInt(r.balanceAfterMicro.toString()) >= 0n),
      `${tag}: no movement left the balance negative`,
    );
    const sold = rows.reduce((s, r) => s + -BigInt(r.deltaMicro.toString()), 0n);
    check(sold === BigInt(STOCK) * UNIT, `${tag}: movements add up to the stock that was seeded`);
    const again = await Promise.all(ok.map((id) => sell([[product, 1]], id)));
    check(
      again.every((r) => r === 'ok'),
      `${tag}: retrying every successful order is accepted`,
    );
    check(
      (await movements.countDocuments({ productId: product, movementType: 'SALE_ISSUE' })) === STOCK,
      `${tag}: the retries deducted nothing more`,
    );
  }

  // Two-line orders that take the same two products in opposite order, with stock for exactly half of them.
  const a = new ObjectId();
  const b = new ObjectId();
  const PAIRS = Math.max(2, Math.floor(BUYERS / 2));
  const half = Math.floor(PAIRS / 2);
  await seed(a, half);
  await seed(b, half);
  const mixed = await Promise.all(
    Array.from({ length: PAIRS }, (_, i) =>
      sell(
        i % 2
          ? [
              [a, 1],
              [b, 1],
            ]
          : [
              [b, 1],
              [a, 1],
            ],
        `mix-${i}`,
      ),
    ),
  );
  const mixedOk = mixed.filter((r) => r === 'ok').length;
  const mixedOther = mixed.filter((r) => r !== 'ok' && r !== 'INSUFFICIENT_STOCK');
  check(
    mixedOther.length === 0,
    `mixed-order lines: every order finished as ok or INSUFFICIENT_STOCK (other: ${JSON.stringify([...new Set(mixedOther)])})`,
  );
  check(mixedOk <= half, `mixed-order lines: no more than ${half} orders succeeded (got ${mixedOk})`);
  const [ha, hb] = [await onHand(a), await onHand(b)];
  check(ha >= 0n && hb >= 0n, 'mixed-order lines: neither product went negative');
  check(
    ha === hb && ha === BigInt(half - mixedOk) * UNIT,
    `mixed-order lines: both balances equal seeded stock minus successful orders (${ha}, ${hb})`,
  );
} finally {
  if (dbName.startsWith('kpf_loadtest_')) await ctx.db.dropDatabase();
  await ctx.close();
}

console.log(failures.length ? `\n${failures.length} check(s) FAILED` : '\nAll stock-race checks passed.');
process.exit(failures.length ? 1 : 0);
