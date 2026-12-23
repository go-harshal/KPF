// Worker process: sends queued email, publishes what was set for a time, moves overdue support tickets up a level, and purges
// unverified registrations and abandoned drafts.
// Run: npm run -w apps/api worker
import { uploadPolicy } from '@kpf/shared';
import { loadEnv } from '../config/env.js';
import { connect } from '../db/client.js';
import { createCaptureTransport } from '../email/outbox.js';
import { createSmtpTransport } from '../email/smtp-transport.js';
import { createLogger } from '../logging/logger.js';
import { createExportService } from '../services/export-service.js';
import { createInAppNotifier } from '../notifications/in-app-notifier.js';
import { createFcmSender } from '../push/fcm.js';
import { createInventoryService } from '../services/inventory-service.js';
import { createInvoiceService } from '../services/invoice-service.js';
import { createPaymentService } from '../services/payment-service.js';
import { createRazorpayGateway } from '../services/razorpay-gateway.js';
import { createSettingsService } from '../services/settings-service.js';
import { createDashboardService } from '../services/dashboard-service.js';
import { createFileStorage } from '../uploads/storage.js';
import { createCatalogueMastersService } from '../services/catalogue-masters-service.js';
import { createProductService } from '../services/product-service.js';
import { createTicketService } from '../services/ticket-service.js';
import {
  escalateTickets,
  publishScheduled,
  purgeAbandonedDrafts,
  purgeAbandonedUploads,
  purgeUnpostedCustomerImports,
  purgeUnverifiedRegistrations,
  sendQueuedEmails,
  sendQueuedPushes,
  sweepCouponExpiry,
  sweepLowStock,
} from './jobs.js';

const env = loadEnv();
const log = createLogger({ service: 'kpf-worker' });

// Email transport. smtp sends through whatever provider or relay the owner names at deployment time (settings: SMTP_*, the
// password comes from a secrets manager). capture keeps messages in memory and is for development and test only.
let transport;
if (env.emailTransport === 'smtp') {
  transport = createSmtpTransport({ ...env.smtp, from: env.emailFromAddress });
  const check = await transport.verify();
  // Not fatal: the provider may be briefly down, and queued messages are retried. The log carries a short code only.
  log(check.ok ? 'info' : 'warn', {
    message: check.ok ? 'smtp server accepted the connection' : 'smtp server check failed',
    code: check.code,
  });
} else {
  if (env.nodeEnv !== 'development' && env.nodeEnv !== 'test') {
    log('error', { message: 'the capture email transport only keeps messages in memory and is for development and test only' });
    process.exit(1);
  }
  transport = createCaptureTransport();
}
const { client, db, close } = await connect({ uri: env.mongodbUri, dbName: env.mongodbDb, appName: 'kpf-worker' });
// Collections and indexes are made by the migrate step (scripts/ensure-collections.js), never here: the worker's database account
// may not have the right to (db/app-role.js).

// The worker must see the same private directory as the API (a shared volume), because it deletes abandoned files.
const storage = createFileStorage({ rootDir: env.assetStorageDir });

const exportService = createExportService({
  client: null,
  db,
  storage,
  dashboard: createDashboardService({ db }),
});

const notifier = createInAppNotifier({ db, log });
const settings = createSettingsService({ db });
const masters = createCatalogueMastersService({ client, db });
const products = createProductService({ client, db });
const tickets = createTicketService({
  client,
  db,
  targets: () => settings.ticketTargets(),
  policy: () => settings.ticketPolicy(),
});

// Payments still open are asked about again for a few days (PRD 13.2), and refunds still waiting are sent again.
const { keyId, keySecret, webhookSecret } = env.razorpay ?? {};
const payments = createPaymentService({
  client,
  db,
  gateway: keyId && keySecret ? createRazorpayGateway({ keyId, keySecret }) : null,
  webhookSecret,
  inventory: createInventoryService({ client, db }),
  onPaid: (orderId) => notifier.order('PAYMENT_CONFIRMED', orderId),
  onRefunded: (refundId) => notifier.refunded(refundId),
});

const running = new Set();
const every = (ms, name, job) =>
  setInterval(async () => {
    if (running.has(name)) return; // never overlap two runs of the same job in this process
    running.add(name);
    try {
      const result = await job();
      if (Object.values(result).some((n) => n > 0)) log('info', { message: `${name} job ran`, ...result });
    } catch (err) {
      log('error', { message: `${name} job failed`, code: err?.code ?? err?.name });
    } finally {
      running.delete(name);
    }
  }, ms);

const invoices = createInvoiceService({ client, db, log });
const pushSender = env.fcm ? createFcmSender(env.fcm) : null;
const timers = [
  every(15_000, 'email', () => sendQueuedEmails({ db, transport })),
  every(15_000, 'push', () => sendQueuedPushes({ db, sender: pushSender })),
  every(30_000, 'scheduled-publishing', () =>
    publishScheduled({
      db,
      masters,
      products,
      onError: (err) => log('error', { message: 'a timed publication failed', code: err?.code ?? err?.name }),
    }),
  ),
  every(60_000, 'ticket-escalation', () =>
    escalateTickets({
      tickets,
      notifier,
      onError: (err) => log('error', { message: 'an escalation notice failed', code: err?.code ?? err?.name }),
    }),
  ),
  every(5 * 60 * 1000, 'payment-status', () => payments.checkPending()),
  every(5 * 60 * 1000, 'invoices', () => invoices.issueMissing()),
  every(10_000, 'exports', () => exportService.processQueued()),
  every(60_000, 'export-expiry', () => exportService.sweepExpired()),
  every(5 * 60 * 1000, 'low-stock', async () => sweepLowStock({ db, notifier, threshold: await settings.lowStockThreshold() })),
  every(60 * 60 * 1000, 'coupon-expiry', () => sweepCouponExpiry({ db, notifier })),
  every(60 * 60 * 1000, 'purge', () => purgeUnverifiedRegistrations({ db, days: env.unverifiedRegistrationPurgeDays })),
  every(60 * 60 * 1000, 'drafts', () => purgeAbandonedDrafts({ db, days: env.draftPurgeDays })),
  every(60 * 60 * 1000, 'customer-import-files', () => purgeUnpostedCustomerImports({ db, storage, days: env.draftPurgeDays })),
  every(60 * 60 * 1000, 'uploads', () => purgeAbandonedUploads({ db, storage, hours: uploadPolicy.ABANDONED_UPLOAD_HOURS })),
];
log('info', { message: 'worker started', purgeDays: env.unverifiedRegistrationPurgeDays, draftPurgeDays: env.draftPurgeDays });
purgeUnverifiedRegistrations({ db, days: env.unverifiedRegistrationPurgeDays }).catch((err) =>
  log('error', { message: 'purge failed', code: err?.code }),
);
for (const sig of ['SIGTERM', 'SIGINT'])
  process.on(sig, async () => {
    timers.forEach(clearInterval);
    transport.close?.();
    await close();
    process.exit(0);
  });
