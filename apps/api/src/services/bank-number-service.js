// Bank transaction number on counter cash entered by Super Admin (owner 2026-12-08, OPEN-13, D-0083).
// Rules: the entry must be APPROVED counter cash (approvalMode WAIVED_SUPER_ADMIN_COUNTER); a number can be used once ever,
// including numbers that were later replaced (the reservation row is never deleted); replacing needs a reason; two numbers that
// differ only in case, spaces or separators are the same number; the system does not check the number against any bank (SEC-043).
// Everything below commits in one MongoDB transaction together with the stored idempotent answer and the audit event.
import { ObjectId } from 'mongodb';
import { ApiError, uniquenessKeys } from '@kpf/shared';
import { executeIdempotent, parseIdempotencyKey, requestHash } from '../db/idempotency.js';
import { appendAuditEvent } from '../db/audit.js';

const OPERATION_ID = 'post_admin_cash_collections_id_bank_transaction_number';
const used = () =>
  new ApiError(
    409,
    'BANK_NUMBER_ALREADY_USED',
    'Bank transaction number already used',
    'This bank transaction number has already been recorded. A number can be used once.',
  );

const str = (v) => (v === undefined || v === null ? undefined : String(v));

export function toCashResource(doc) {
  const out = {
    id: String(doc._id),
    invoiceId: str(doc.invoiceId),
    orderId: str(doc.orderId),
    orderNumber: doc.orderNumber ?? undefined,
    customerName: doc.customerName ?? undefined,
    customerId: str(doc.customerId),
    status: doc.status,
    amountPaise: Number(doc.amountPaise),
    currency: 'INR',
    receiptReference: doc.receiptReference ?? undefined,
    collectedAt: doc.collectedAt ? new Date(doc.collectedAt).toISOString() : undefined,
    collectedBy: doc.collectedBy
      ? { id: String(doc.collectedBy.id ?? doc.collectedBy), displayName: doc.collectedBy.displayName ?? 'Unknown' }
      : undefined,
    customerConfirmedAt: doc.customerConfirmedAt ? new Date(doc.customerConfirmedAt).toISOString() : undefined,
    rejectionReason: doc.rejectionReason ?? undefined,
    disputeReason: doc.disputeReason ?? undefined,
    reversalReason: doc.reversalReason ?? undefined,
    note: doc.note ?? undefined,
    location: doc.location ?? undefined,
    evidenceAssetIds: doc.evidenceAssetIds?.length ? doc.evidenceAssetIds.map(String) : undefined,
    approvedBy: doc.approvedBy ? { id: String(doc.approvedBy.id), displayName: doc.approvedBy.displayName } : undefined,
    approvedAt: doc.approvedAt ? new Date(doc.approvedAt).toISOString() : undefined,
    correctedBy: doc.correctedBy ? { id: String(doc.correctedBy.id), displayName: doc.correctedBy.displayName } : undefined,
    approvalMode: doc.approvalMode,
    reconciliationStatus: doc.reconciliationStatus,
    bankTransactionNumber: doc.bankTransactionNumber ?? undefined,
    bankNumberRecordedAt: doc.bankNumberRecordedAt ? new Date(doc.bankNumberRecordedAt).toISOString() : undefined,
    version: doc.version,
  };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined));
}

export function createBankNumberService({ client, db, clock = () => new Date() }) {
  const cash = db.collection('cashCollectionRequests');
  const reservations = db.collection('bankNumberReservations');

  async function record({ id, body, actor, idempotencyKey, ip, requestId }) {
    const key = uniquenessKeys.bankNumberKey(body.bankTransactionNumber);
    if (key === null)
      throw new ApiError(422, 'BANK_NUMBER_TOO_SHORT', 'Bank transaction number not accepted', 'Enter at least 4 letters or digits.');
    if (!ObjectId.isValid(id) || String(new ObjectId(id)) !== id) throw notFound();
    const _id = new ObjectId(id);
    const typed = body.bankTransactionNumber.trim();
    const idem = parseIdempotencyKey(idempotencyKey);
    const fingerprint = requestHash({ operationId: OPERATION_ID, id, body });

    try {
      const result = await executeIdempotent(
        { client, db },
        { scope: `${OPERATION_ID}:${actor.id}:${id}`, key: idem, requestHash: fingerprint },
        async (session) => {
          const entry = await cash.findOne({ _id }, { session });
          if (!entry) throw notFound();
          if (entry.status !== 'APPROVED' || entry.approvalMode !== 'WAIVED_SUPER_ADMIN_COUNTER')
            throw new ApiError(
              409,
              'CASH_NOT_COUNTER_CASH',
              'Not counter cash',
              'A bank transaction number can only be recorded on approved counter cash entered by Super Admin.',
            );
          if (entry.version !== body.expectedVersion)
            throw new ApiError(412, 'VERSION_MISMATCH', 'Record changed', 'This entry was changed by someone else. Reload and try again.');
          const previous = entry.bankTransactionNumber ?? null;
          const previousKey = previous === null ? null : uniquenessKeys.bankNumberKey(previous);
          if (previousKey === key) throw used();
          if (previous !== null && !body.reason)
            throw new ApiError(422, 'REASON_REQUIRED', 'Reason required', 'Give a reason to replace the bank transaction number.');
          if (await reservations.findOne({ _id: key }, { session, projection: { _id: 1 } })) throw used();

          const at = clock();
          await reservations.insertOne(
            { _id: key, cashCollectionId: _id, reservedAt: at, reservedBy: actor.id, replacedAt: null },
            { session },
          );
          if (previousKey !== null)
            await reservations.updateOne({ _id: previousKey, cashCollectionId: _id }, { $set: { replacedAt: at } }, { session });
          const updated = await cash.findOneAndUpdate(
            { _id, version: body.expectedVersion, status: 'APPROVED', approvalMode: 'WAIVED_SUPER_ADMIN_COUNTER' },
            {
              $set: {
                bankTransactionNumber: typed,
                reconciliationStatus: 'BANK_NUMBER_RECORDED',
                bankNumberRecordedAt: at,
                bankNumberRecordedBy: actor.id,
                updatedAt: at,
              },
              $inc: { version: 1 },
            },
            { session, returnDocument: 'after' },
          );
          if (!updated)
            throw new ApiError(412, 'VERSION_MISMATCH', 'Record changed', 'This entry was changed by someone else. Reload and try again.');
          await appendAuditEvent(
            db,
            {
              actorUserId: String(actor.id),
              actorRole: actor.role,
              actorName: actor.fullName,
              action: previous === null ? 'CASH_BANK_NUMBER_RECORDED' : 'CASH_BANK_NUMBER_REPLACED',
              module: 'cash',
              targetType: 'cashCollectionRequest',
              targetId: id,
              before: { bankTransactionNumber: previous, reconciliationStatus: entry.reconciliationStatus, version: entry.version },
              after: { bankTransactionNumber: typed, reconciliationStatus: 'BANK_NUMBER_RECORDED', version: updated.version },
              ip,
              requestId,
              reason: body.reason ?? null,
            },
            { session, clock },
          );
          return { status: 200, body: toCashResource(updated) };
        },
        { clock },
      );
      return { status: result.status, data: result.body };
    } catch (err) {
      // Two people typing the same number at once: the reservation's unique _id decides; the loser is told "already used".
      if (err?.code === 11000) throw used();
      throw err;
    }
  }

  return Object.freeze({ record });
}

function notFound() {
  return new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
}
