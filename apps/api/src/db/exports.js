// Export jobs (D-0139; PRD 14, 16.4). A job is asked for by Super Admin, built by the worker, and its file is kept only for a short time.
const bson = (type, extra = {}) => ({ bsonType: type, ...extra });
const nullable = (type, extra = {}) => ({ bsonType: [type, 'null'], ...extra });

export const EXPORT_JOBS = 'exportJobs';
export const EXPORT_TYPES_BUILT = Object.freeze(['SALES_MONTHLY', 'SALES_YEARLY', 'AUDIT', 'LEDGER']);
// One audit file holds at most this many events and covers at most this many days (D-0248).
export const AUDIT_EXPORT_MAX_ROWS = 10000;
export const AUDIT_EXPORT_MAX_DAYS = 366;
export const EXPORT_STATUSES = Object.freeze(['QUEUED', 'PROCESSING', 'READY', 'FAILED', 'EXPIRED']);
export const MAX_OPEN_EXPORTS = 5;

export const exportJobsSpec = Object.freeze({
  name: EXPORT_JOBS,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['requestedBy', 'exportType', 'filters', 'status', 'createdAt', 'updatedAt'],
      properties: {
        requestedBy: bson('objectId'),
        requestedByName: bson('string', { maxLength: 200 }),
        exportType: bson('string', { maxLength: 40 }),
        filters: bson('object'),
        status: { enum: EXPORT_STATUSES },
        startedAt: nullable('date'),
        readyAt: nullable('date'),
        expiresAt: nullable('date'),
        storageKey: nullable('string', { maxLength: 64 }),
        bytes: { bsonType: ['int', 'long', 'null'] },
        checksumSha256: nullable('string', { maxLength: 64 }),
        errorCode: nullable('string', { maxLength: 60 }),
        createdAt: bson('date'),
        updatedAt: bson('date'),
      },
    },
  },
  indexes: [
    { key: { requestedBy: 1, createdAt: -1 }, options: { name: 'by_requester' } },
    { key: { status: 1, createdAt: 1 }, options: { name: 'by_status_oldest' } },
  ],
});
export const EXPORT_SPECS = Object.freeze([exportJobsSpec]);
