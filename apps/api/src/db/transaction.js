// Transaction defaults for money, stock and order state (Blueprint 5.5).
// Snapshot reads plus majority writes give a consistent view and durable commits.
export const TX_OPTIONS = Object.freeze({
  readConcern: { level: 'snapshot' },
  writeConcern: { w: 'majority' },
  readPreference: 'primary',
  maxCommitTimeMS: 10000,
});

/**
 * Run `work(session)` in a transaction and return its result.
 * The driver retries `work` on TransientTransactionError and retries the commit on UnknownTransactionCommitResult,
 * so `work` MUST be safe to run more than once: only database operations that pass `{ session }`, no emails,
 * no HTTP calls, no counters held in memory. Keep it short.
 */
export async function runInTransaction(client, work, options = {}) {
  const session = client.startSession();
  try {
    return await session.withTransaction(() => work(session), { ...TX_OPTIONS, ...options });
  } finally {
    await session.endSession();
  }
}
