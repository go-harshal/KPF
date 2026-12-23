// Import jobs (D-0186; PRD 19.1). A job reads one uploaded CSV file. Opening stock, prices, products, customers (D-0318) and
// opening balances of customers (D-0286) and suppliers (D-0298) can be imported.
const bson = (type, extra = {}) => ({ bsonType: type, ...extra });
const nullable = (type, extra = {}) => ({ bsonType: [type, 'null'], ...extra });

export const IMPORT_JOBS = 'importJobs';
export const IMPORT_TYPES = Object.freeze(['CUSTOMERS', 'PRODUCTS', 'PRICES', 'OPENING_STOCK', 'LEDGER_OPENING', 'SUPPLIER_OPENING']);
export const IMPORT_TYPES_BUILT = Object.freeze(['CUSTOMERS', 'PRICES', 'OPENING_STOCK', 'PRODUCTS', 'LEDGER_OPENING', 'SUPPLIER_OPENING']);
export const IMPORT_STATUSES = Object.freeze(['UPLOADED', 'VALIDATING', 'VALIDATED', 'COMMITTED', 'ROLLED_BACK', 'FAILED']);

export const importJobsSpec = Object.freeze({
  name: IMPORT_JOBS,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['importType', 'fileAssetId', 'createdBy', 'status', 'version', 'createdAt', 'updatedAt'],
      properties: {
        importType: { enum: [...IMPORT_TYPES] },
        fileAssetId: bson('objectId'),
        createdBy: bson('objectId'),
        status: { enum: [...IMPORT_STATUSES] },
        rowCount: bson('int'),
        validRows: bson('int'),
        rejectedRows: bson('int'),
        committedRows: bson('int'),
        // at most 100 row problems are kept; the counts above are always complete
        errors: bson('array', { maxItems: 500 }),
        // the rows that passed validation (at most OPENING_STOCK_MAX_ROWS), posted by the commit
        rows: bson('array', { maxItems: 600 }),
        // products already created by the commit, so a repeated commit does not report them as failures
        postedSkus: bson('array', { maxItems: 600 }),
        // what the commit made, so the batch can be undone (D-0325); an entry is taken out when its record has been undone
        createdRecords: bson('array', {
          maxItems: 600,
          items: {
            bsonType: 'object',
            required: ['line', 'id', 'count'],
            properties: { line: bson('int'), id: bson('objectId'), count: bson('int', { minimum: 1 }) },
          },
        }),
        rolledBackRows: bson('int'),
        keptRows: bson('int'),
        rolledBackAt: nullable('date'),
        tokenHash: nullable('string', { maxLength: 64 }),
        validatedAt: nullable('date'),
        lockUntil: nullable('date'),
        completedAt: nullable('date'),
        version: bson('int', { minimum: 1 }),
        createdAt: bson('date'),
        updatedAt: bson('date'),
      },
    },
  },
  indexes: [
    // one file feeds one job, so a file can never be posted twice through two jobs
    { key: { fileAssetId: 1 }, options: { name: 'uniq_file', unique: true } },
    { key: { createdAt: -1, _id: -1 }, options: { name: 'by_newest' } },
  ],
});
export const IMPORT_SPECS = Object.freeze([importJobsSpec]);
