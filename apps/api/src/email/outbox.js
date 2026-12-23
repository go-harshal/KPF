// Email queue (Blueprint 2: a worker sends email). The API only writes a row; the worker sends it. A message that holds a
// one-time link keeps the link in `payload` only until it is sent, then the payload is removed. Rows are purged after 7 days.
const DAY = 86400 * 1000;

export function createOutbox({ db, clock = () => new Date() }) {
  const coll = db.collection('emailOutbox');
  return {
    // `session` lets a caller queue the message in the same transaction as the change that needs it (an invitation is then never
    // lost or sent for a change that rolled back).
    async enqueue({ to, template, locale = 'en', payload = null, dedupeKey, session }) {
      const t = clock();
      await coll.insertOne(
        {
          to,
          template,
          locale: locale === 'hi' ? 'hi' : 'en',
          payload,
          ...(dedupeKey ? { dedupeKey } : {}), // unique: the same notice is never queued twice
          status: 'PENDING',
          attempts: 0,
          nextAttemptAt: t,
          lockedUntil: null,
          createdAt: t,
          sentAt: null,
          lastError: null,
          purgeAt: new Date(t.getTime() + 7 * DAY),
        },
        session ? { session } : undefined,
      );
    },
  };
}

// Transports. `capture` keeps messages in memory for tests and local work. The real one is smtp-transport.js (any SMTP provider).
export function createCaptureTransport() {
  const sent = [];
  return { name: 'capture', sent, send: async (message) => void sent.push(message) };
}
