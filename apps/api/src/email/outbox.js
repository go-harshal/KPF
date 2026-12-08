// Email queue (Blueprint 2: a worker sends email). The API only writes a row; the worker sends it. A message that holds a
// one-time link keeps the link in `payload` only until it is sent, then the payload is removed. Rows are purged after 7 days.
const DAY = 86400 * 1000;

export function createOutbox({ db, clock = () => new Date() }) {
  const coll = db.collection('emailOutbox');
  return {
    async enqueue({ to, template, locale = 'en', payload = null }) {
      const t = clock();
      await coll.insertOne({
        to,
        template,
        locale: locale === 'hi' ? 'hi' : 'en',
        payload,
        status: 'PENDING',
        attempts: 0,
        nextAttemptAt: t,
        lockedUntil: null,
        createdAt: t,
        sentAt: null,
        lastError: null,
        purgeAt: new Date(t.getTime() + 7 * DAY),
      });
    },
  };
}

// Transports. `capture` keeps messages in memory for tests and local work. SES is NOT BUILT: it needs an AWS account, a verified
// sending domain and production access, none of which exist yet. Selecting it makes the worker refuse to start (see worker/run.js).
export function createCaptureTransport() {
  const sent = [];
  return { name: 'capture', sent, send: async (message) => void sent.push(message) };
}
