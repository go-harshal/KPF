// The private upload pipeline (D-0102), in three steps that the contract names:
//   1. intent   POST /assets/upload-intents (or /admin/...): the server decides whether this file may be uploaded at all (purpose,
//               type, extension, size) and hands back a one-time token and an address. Nothing is accepted yet.
//   2. content  PUT /assets/{id}/content: the raw bytes, counted while they arrive, into private quarantine. Status UPLOADED.
//   3. complete POST /assets/{id}/complete: the checksum is compared, the real type is read from the content, pictures are
//               decoded and re-encoded, the scanner (if one is set) looks at the file, and only then the status is AVAILABLE.
// Every status change is one conditional update (compare and set), so two requests at once, a retry and the clean-up job can never
// both win. A refused or abandoned upload keeps its row (status REJECTED, a fixed reason code) and loses its bytes.
// Not in this file: serving a file back. No download operation exists in the contract yet, and who may read which file depends on
// features that are not built (catalogue, tickets, invoices), so nothing can read an AVAILABLE file today (see D-0102).
import { ObjectId } from 'mongodb';
import { ApiError, uploadPolicy } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { runInTransaction } from '../db/transaction.js';
import { securityEvent } from '../logging/logger.js';
import { constantTimeEqual, randomToken, sha256Hex } from '../security/tokens.js';
import { inspectFile } from '../uploads/inspect.js';
import { ScannerUnavailableError } from '../uploads/scanner.js';
import { StorageError } from '../uploads/storage.js';
import { NO_OWNER } from './session-service.js';

const HEX24 = /^[a-f0-9]{24}$/;
const LOCK_MS = 2 * 60 * 1000;
const OPEN = ['PENDING_UPLOAD', 'UPLOADED', 'SCANNING'];

// Plain-language text for each reason code. The code is the contract; the text is only a convenience (apps translate by code).
const REASON_TEXT = Object.freeze({
  PURPOSE_NOT_SUPPORTED: 'This kind of upload is not supported.',
  TYPE_NOT_ALLOWED: 'This file type is not allowed for this purpose.',
  EXTENSION_MISMATCH: 'The file name ending does not match the file type.',
  FILE_NAME_NOT_USABLE: 'The file name cannot be used.',
  SIZE_NOT_VALID: 'The file size is not valid.',
  FILE_TOO_LARGE: 'The file is larger than the allowed size.',
  SIZE_MISMATCH: 'The file received is not the size that was declared.',
  CHECKSUM_MISMATCH: 'The file received is not the file the checksum was made from.',
  TYPE_MISMATCH: 'The content of the file is not the declared type.',
  NOT_A_VALID_FILE: 'The file is damaged or not a valid file of this type.',
  IMAGE_TOO_LARGE: 'The picture has too many pixels.',
  ACTIVE_CONTENT: 'The file contains active content, which is not allowed.',
  MALWARE_FOUND: 'The file was refused by the malware scan.',
  EXPIRED: 'The upload was not finished in time.',
});

export const refusal = (reason, status = 422) =>
  new ApiError(status, 'UPLOAD_REJECTED', 'Upload rejected', REASON_TEXT[reason] ?? 'The upload was refused.', { meta: { reason } });
const badToken = () => new ApiError(403, 'UPLOAD_TOKEN_INVALID', 'Not permitted', 'The upload token is missing or not valid.');
const gone = () => new ApiError(410, 'UPLOAD_EXPIRED', 'Upload expired', 'This upload address has expired. Ask for a new one.');

export function createAssetService({ client, db, config, clock = () => new Date(), storage, scanner, log = () => {} }) {
  const assets = db.collection('fileAssets');

  const toResource = (a, baseUrl, extra = {}) => ({
    id: String(a._id),
    uploadUrl: `${baseUrl}/api/v1/assets/${a._id}/content`,
    ...extra,
    expiresAt: a.expiresAt.toISOString(),
    maxBytes: a.maxBytes,
    checksumRequired: true,
    status: a.status,
  });

  async function find(id) {
    if (typeof id !== 'string' || !HEX24.test(id)) return null;
    return assets.findOne({ _id: new ObjectId(id) });
  }
  const tokenOk = (asset, token) =>
    typeof token === 'string' && token.length >= 16 && token.length <= 512 && constantTimeEqual(sha256Hex(token), asset.tokenHash);

  // Ends an upload for good: status REJECTED with a reason, and the quarantined bytes (if any) are deleted.
  async function reject(asset, reason, extra = {}) {
    const at = clock();
    const before = await assets.findOneAndUpdate(
      { _id: asset._id, status: { $in: OPEN } },
      {
        $set: {
          status: 'REJECTED',
          rejectReason: reason,
          rejectedAt: at,
          updatedAt: at,
          uploadLockUntil: null,
          scanLockUntil: null,
          quarantineKey: null,
          ...extra,
        },
      },
      { returnDocument: 'before' },
    );
    const key = before?.quarantineKey ?? asset.quarantineKey;
    if (key) await storage.remove('quarantine', key).catch(() => {});
    securityEvent(log, 'upload.rejected', { assetId: String(asset._id), purpose: asset.purpose, reason });
  }

  return {
    // For the authorisation step: who owns this upload, and for which purpose. An unknown or malformed id has no owner, so it
    // answers 404 exactly like someone else's upload.
    async resourceFor(id) {
      const a = await find(id);
      return a ? { ownerId: String(a.ownerId), purpose: a.purpose } : { ownerId: NO_OWNER };
    },

    async createIntent({ user, body, baseUrl, requestId, ip }) {
      const check = uploadPolicy.checkIntent(body, config.uploadCaps);
      if (!check.ok) throw refusal(check.reason);
      const token = randomToken(32);
      const at = clock();
      const doc = {
        _id: new ObjectId(),
        ownerId: user._id,
        ownerType: user.principalType,
        purpose: body.purpose,
        displayName: check.name,
        declaredType: check.contentType,
        declaredSize: body.sizeBytes,
        maxBytes: check.maxBytes,
        status: 'PENDING_UPLOAD',
        tokenHash: sha256Hex(token),
        expiresAt: new Date(at.getTime() + config.uploadUrlTtlSeconds * 1000),
        uploadLockUntil: null,
        scanLockUntil: null,
        createdAt: at,
        updatedAt: at,
      };
      if (user.principalType === 'MANAGEMENT') {
        // A management upload is an audited action (the contract's x-audit-event); the row and its event commit together.
        await runInTransaction(client, async (session) => {
          await assets.insertOne(doc, { session });
          await appendAuditEvent(
            db,
            {
              actorUserId: String(user._id),
              actorRole: user.managementRole,
              actorName: user.fullName,
              action: 'upload_intents.create',
              module: 'uploads',
              targetType: 'fileAssets',
              targetId: String(doc._id),
              before: null,
              after: { purpose: doc.purpose, declaredType: doc.declaredType, declaredSize: doc.declaredSize, maxBytes: doc.maxBytes },
              ip,
              requestId,
            },
            { session, clock },
          );
        });
      } else await assets.insertOne(doc);
      return {
        status: 200,
        data: toResource(doc, baseUrl, { requiredHeaders: { 'Content-Type': doc.declaredType, 'X-Upload-Token': token } }),
      };
    },

    // Receives the bytes. `stream` is the request itself.
    async receive({ id, token, stream, contentType, contentLength, baseUrl }) {
      const asset = await find(id);
      if (!asset) throw new ApiError(404, 'NOT_FOUND', 'Not found');
      if (!tokenOk(asset, token)) throw badToken();
      const now = clock();
      if (asset.status !== 'PENDING_UPLOAD')
        throw new ApiError(409, 'UPLOAD_ALREADY_RECEIVED', 'Conflict', 'The bytes for this upload were already received.');
      if (asset.expiresAt <= now) throw gone();
      const mediaType = String(contentType ?? '')
        .split(';')[0]
        .trim()
        .toLowerCase();
      if (mediaType !== asset.declaredType)
        throw new ApiError(
          415,
          'UNSUPPORTED_MEDIA_TYPE',
          'Unsupported media type',
          'Content-Type must be the type declared for this upload.',
        );
      if (contentLength !== undefined) {
        // Decided from the headers alone, before one byte is read. The connection is closed so the rest is not received.
        if (contentLength > asset.maxBytes) {
          await reject(asset, 'FILE_TOO_LARGE');
          throw Object.assign(refusal('FILE_TOO_LARGE', 413), { headers: { Connection: 'close' } });
        }
        if (contentLength !== asset.declaredSize) {
          await reject(asset, 'SIZE_MISMATCH');
          throw Object.assign(refusal('SIZE_MISMATCH'), { headers: { Connection: 'close' } });
        }
      }
      const claimed = await assets.findOneAndUpdate(
        {
          _id: asset._id,
          status: 'PENDING_UPLOAD',
          expiresAt: { $gt: now },
          $or: [{ uploadLockUntil: null }, { uploadLockUntil: { $lte: now } }],
        },
        { $set: { uploadLockUntil: new Date(now.getTime() + LOCK_MS), updatedAt: now } },
        { returnDocument: 'after' },
      );
      if (!claimed) throw new ApiError(409, 'UPLOAD_BUSY', 'Conflict', 'Another request is sending the bytes for this upload.');
      let stored;
      try {
        stored = await storage.receive(stream, { maxBytes: asset.maxBytes });
      } catch (err) {
        if (err instanceof StorageError && err.code === 'TOO_LARGE') {
          await reject(asset, 'FILE_TOO_LARGE');
          throw Object.assign(refusal('FILE_TOO_LARGE', 413), { headers: { Connection: 'close' } });
        }
        // The client went away, or the disk failed. The upload stays open for a retry until it expires.
        await assets.updateOne({ _id: asset._id, status: 'PENDING_UPLOAD' }, { $set: { uploadLockUntil: null, updatedAt: clock() } });
        if (err?.code === 'ERR_STREAM_PREMATURE_CLOSE' || err?.code === 'ECONNRESET' || err?.name === 'AbortError')
          throw new ApiError(400, 'UPLOAD_INTERRUPTED', 'Bad request', 'The upload was interrupted before all bytes arrived.');
        throw err;
      }
      if (stored.bytes !== asset.declaredSize) {
        await storage.remove('quarantine', stored.key).catch(() => {});
        await reject(asset, 'SIZE_MISMATCH');
        throw refusal('SIZE_MISMATCH');
      }
      const at = clock();
      const updated = await assets.findOneAndUpdate(
        { _id: asset._id, status: 'PENDING_UPLOAD' },
        {
          $set: {
            status: 'UPLOADED',
            quarantineKey: stored.key,
            receivedBytes: stored.bytes,
            receivedSha256: stored.sha256,
            uploadedAt: at,
            uploadLockUntil: null,
            updatedAt: at,
          },
        },
        { returnDocument: 'after' },
      );
      if (!updated) {
        await storage.remove('quarantine', stored.key).catch(() => {});
        throw new ApiError(409, 'UPLOAD_ALREADY_RECEIVED', 'Conflict', 'This upload is no longer open.');
      }
      return { status: 200, data: toResource(updated, baseUrl) };
    },

    async complete({ id, body, baseUrl }) {
      const asset = await find(id);
      if (!asset) throw new ApiError(404, 'NOT_FOUND', 'Not found');
      if (!tokenOk(asset, body.uploadToken)) throw badToken();
      // Asking again for something that already finished gives the same answer again.
      if (asset.status === 'AVAILABLE') return { status: 200, data: toResource(asset, baseUrl) };
      if (asset.status === 'REJECTED') throw refusal(asset.rejectReason ?? 'NOT_A_VALID_FILE');
      const now = clock();
      if (asset.status === 'PENDING_UPLOAD') {
        if (asset.expiresAt <= now) throw gone();
        throw new ApiError(409, 'UPLOAD_NOT_RECEIVED', 'Conflict', 'No bytes have been received for this upload yet.');
      }
      const claimed = await assets.findOneAndUpdate(
        { _id: asset._id, $or: [{ status: 'UPLOADED' }, { status: 'SCANNING', scanLockUntil: { $lte: now } }] },
        { $set: { status: 'SCANNING', scanLockUntil: new Date(now.getTime() + LOCK_MS), updatedAt: now } },
        { returnDocument: 'after' },
      );
      if (!claimed) {
        const again = await find(id);
        if (again?.status === 'AVAILABLE') return { status: 200, data: toResource(again, baseUrl) };
        throw new ApiError(409, 'UPLOAD_BUSY', 'Conflict', 'This upload is being checked by another request.');
      }
      if (String(body.checksumSha256).toLowerCase() !== claimed.receivedSha256) {
        await reject(claimed, 'CHECKSUM_MISMATCH');
        throw refusal('CHECKSUM_MISMATCH');
      }
      let buffer;
      try {
        buffer = await storage.read('quarantine', claimed.quarantineKey, { maxBytes: claimed.maxBytes });
      } catch (err) {
        if (err instanceof StorageError) {
          await reject(claimed, 'NOT_A_VALID_FILE');
          throw refusal('NOT_A_VALID_FILE');
        }
        throw err;
      }
      const inspected = await inspectFile({ declaredType: claimed.declaredType, buffer });
      if (!inspected.ok) {
        await reject(claimed, inspected.reason);
        throw refusal(inspected.reason);
      }
      let scan;
      try {
        scan = await scanner.scan(buffer);
      } catch (err) {
        if (!(err instanceof ScannerUnavailableError)) throw err;
        // Fail closed: nothing is published. The upload goes back to UPLOADED so the same complete call can be repeated later.
        await assets.updateOne(
          { _id: claimed._id, status: 'SCANNING' },
          { $set: { status: 'UPLOADED', scanLockUntil: null, updatedAt: clock() } },
        );
        log('warn', { event: 'upload.scanner_unavailable', assetId: String(claimed._id), code: err.code });
        throw new ApiError(503, 'SCANNER_UNAVAILABLE', 'Service unavailable', 'The file could not be checked right now. Try again later.', {
          headers: { 'Retry-After': '60' },
        });
      }
      if (scan.result === 'INFECTED') {
        await reject(claimed, 'MALWARE_FOUND', { scanResult: 'INFECTED', scanSignature: scan.signature ?? null });
        throw refusal('MALWARE_FOUND');
      }
      const storageKey = await storage.put(inspected.output);
      const at = clock();
      const done = await assets.findOneAndUpdate(
        { _id: claimed._id, status: 'SCANNING' },
        {
          $set: {
            status: 'AVAILABLE',
            storageKey,
            detectedType: inspected.type,
            bytes: inspected.output.length,
            checksumSha256: sha256Hex(inspected.output),
            width: inspected.width ?? null,
            height: inspected.height ?? null,
            reencoded: inspected.reencoded,
            scanResult: scan.result,
            availableAt: at,
            scanLockUntil: null,
            updatedAt: at,
          },
        },
        { returnDocument: 'after' },
      );
      if (!done) {
        await storage.remove('assets', storageKey).catch(() => {});
        throw new ApiError(409, 'UPLOAD_BUSY', 'Conflict', 'This upload changed while it was being checked.');
      }
      // The quarantined original is no longer needed. If this fails the key stays on the row and the clean-up job removes it.
      try {
        await storage.remove('quarantine', claimed.quarantineKey);
        await assets.updateOne({ _id: claimed._id }, { $set: { quarantineKey: null } });
      } catch {
        log('warn', { event: 'upload.quarantine_cleanup_failed', assetId: String(claimed._id) });
      }
      return { status: 200, data: toResource(done, baseUrl) };
    },
  };
}
