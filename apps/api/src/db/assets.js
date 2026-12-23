// fileAssets (Blueprint 5.3: owner, purpose, sanitised original name, detected type, size, checksum, storage key, scan result,
// re-encode result, publication state, createdAt). Rows are never deleted by the application: a refused or abandoned upload keeps
// its row with status REJECTED and a reason, and its bytes are removed ("soft-delete only").
// The token that lets the owner send the bytes is stored only as a SHA-256 hash.
const bson = (type, extra = {}) => ({ bsonType: type, ...extra });
const nullable = (type, extra = {}) => ({ bsonType: [type, 'null'], ...extra });

export const FILE_ASSETS = 'fileAssets';
export const ASSET_STATUSES = Object.freeze(['PENDING_UPLOAD', 'UPLOADED', 'SCANNING', 'AVAILABLE', 'REJECTED']);
export const REJECT_REASONS = Object.freeze([
  'PURPOSE_NOT_SUPPORTED',
  'TYPE_NOT_ALLOWED',
  'EXTENSION_MISMATCH',
  'FILE_NAME_NOT_USABLE',
  'SIZE_NOT_VALID',
  'FILE_TOO_LARGE',
  'SIZE_MISMATCH',
  'CHECKSUM_MISMATCH',
  'TYPE_MISMATCH',
  'NOT_A_VALID_FILE',
  'IMAGE_TOO_LARGE',
  'ACTIVE_CONTENT',
  'MALWARE_FOUND',
  'EXPIRED',
  // The customer's account was deleted (D-0266).
  'OWNER_DELETED',
]);

export const fileAssetsSpec = Object.freeze({
  name: FILE_ASSETS,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: [
        'ownerId',
        'ownerType',
        'purpose',
        'displayName',
        'declaredType',
        'declaredSize',
        'maxBytes',
        'status',
        'tokenHash',
        'expiresAt',
        'createdAt',
        'updatedAt',
      ],
      properties: {
        ownerId: bson('objectId'),
        ownerType: { enum: ['CUSTOMER', 'MANAGEMENT'] },
        purpose: {
          enum: [
            'PRODUCT_IMAGE',
            'AD_BANNER',
            'BRAND_LOGO',
            'PROFILE_IMAGE',
            'TICKET_ATTACHMENT',
            'IMPORT_FILE',
            'INVOICE',
            'STOCK_EVIDENCE',
            'CASH_EVIDENCE',
          ],
        },
        displayName: bson('string', { minLength: 1, maxLength: 100 }),
        declaredType: bson('string', { maxLength: 100 }),
        declaredSize: bson('int'),
        maxBytes: bson('int'),
        status: { enum: ASSET_STATUSES },
        tokenHash: bson('string', { minLength: 64, maxLength: 64 }),
        expiresAt: bson('date'),
        uploadLockUntil: nullable('date'),
        scanLockUntil: nullable('date'),
        quarantineKey: nullable('string', { minLength: 32, maxLength: 32 }),
        storageKey: nullable('string', { minLength: 32, maxLength: 32 }),
        receivedBytes: nullable('int'),
        receivedSha256: nullable('string', { minLength: 64, maxLength: 64 }),
        uploadedAt: nullable('date'),
        detectedType: nullable('string', { maxLength: 100 }),
        bytes: nullable('int'),
        checksumSha256: nullable('string', { minLength: 64, maxLength: 64 }),
        width: nullable('int'),
        height: nullable('int'),
        reencoded: nullable('bool'),
        scanResult: nullable('string', { enum: ['CLEAN', 'INFECTED', 'NOT_SCANNED', null] }),
        scanSignature: nullable('string', { maxLength: 100 }),
        availableAt: nullable('date'),
        rejectReason: nullable('string', { enum: [...REJECT_REASONS, null] }),
        rejectedAt: nullable('date'),
        createdAt: bson('date'),
        updatedAt: bson('date'),
      },
    },
  },
  indexes: [
    { key: { ownerId: 1, createdAt: -1 }, options: { name: 'owner_created' } },
    // Abandoned PENDING_UPLOAD rows are found by expiry, abandoned UPLOADED and SCANNING rows by their last change.
    { key: { status: 1, expiresAt: 1 }, options: { name: 'status_expires' } },
    { key: { status: 1, updatedAt: 1 }, options: { name: 'status_updated' } },
  ],
});
