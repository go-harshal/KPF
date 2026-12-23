// Data imports (D-0186; PRD 19.1). Super Admin only. Three steps: create a job for an uploaded file, validate it (a dry run that
// writes nothing), commit it (posts the valid rows, needs a recent second check and the token the validation returned).
// OPENING_STOCK (D-0186), PRICES (D-0254), PRODUCTS (D-0263) and LEDGER_OPENING (customer opening balances, D-0286) and SUPPLIER_OPENING (D-0298) are built. Rows are posted through the inventory, price rule or
// product service, one at a time. Stock and prices have an idempotency key made from the job and the file line; a product's SKU is
// recorded on the job in the same transaction that creates it. So a retry or a second commit never posts a row twice.
// CUSTOMERS (D-0318) makes onboarding drafts: nobody is signed up until they finish the draft themselves. The rows of a customer
// file are personal details, so they and the file are removed once posted (and by the worker if never posted).
// A batch can be undone (PRD 19.1 step 8; D-0325) for products, prices and customer drafts, and only for records nobody has used
// since. Stock and statement entries are never removed: they are corrected with a stock adjustment or a statement correction.
import { ObjectId } from 'mongodb';
import { ApiError, geographyRules, productRules } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { executeIdempotent, parseIdempotencyKey, requestHash } from '../db/idempotency.js';
import { IMPORT_JOBS, IMPORT_TYPES, IMPORT_TYPES_BUILT } from '../db/imports.js';
import { CATEGORIES, PRICING_CLASSES, PRODUCTS, UNITS } from '../db/catalogue.js';
import { GEO_NODES } from '../db/geo.js';
import { checkCustomerRow, CUSTOMER_FIELDS, CUSTOMER_REQUIRED_FIELDS, readCustomerRow } from '../imports/customer-import-rules.js';
import { constantTimeEqual, randomToken, sha256Hex } from '../security/tokens.js';
import { StorageError } from '../uploads/storage.js';
import { checkProductRow, PRODUCT_FIELDS, PRODUCT_REQUIRED_FIELDS, readProductRow } from '../imports/product-import-rules.js';
import { checkMapping, checkRow, OPENING_STOCK_MAX_ROWS, readRow } from '../imports/opening-stock-rules.js';
import { CUSTOMER_ADDRESSES } from '../db/customers.js';
import { LEDGER_ACCOUNTS, LEDGER_ENTRIES } from '../db/ledgers.js';
import { checkLedgerRow, LEDGER_FIELDS, LEDGER_REQUIRED_FIELDS, readLedgerRow } from '../imports/ledger-import-rules.js';
import { checkSupplierRow, readSupplierRow, SUPPLIER_FIELDS, SUPPLIER_REQUIRED_FIELDS } from '../imports/supplier-import-rules.js';
import { ledgerAccountOf } from './ledger-posting.js';
import { checkPriceRow, groupPriceRows, PRICE_FIELDS, PRICE_REQUIRED_FIELDS, readPriceRow } from '../imports/price-import-rules.js';
import { parseLimit } from './session-service.js';

const MAX_ERRORS = OPENING_STOCK_MAX_ROWS; // one for every refused row, so the reject file is complete
const UNDOABLE = ['PRODUCTS', 'PRICES', 'CUSTOMERS'];
const canRollBack = (j) => UNDOABLE.includes(j.importType) && (j.createdRecords?.length ?? 0) > 0 && !!j.completedAt;
const LOCK_MS = 10 * 60 * 1000;
const FILE_MAX_BYTES = geographyRules.IMPORT_MAX_BYTES;
const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const conflict = (code, detail) => new ApiError(409, code, 'Conflict', detail);
const validation = (errors) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', { meta: { errors } });
const oidOf = (v) => (typeof v === 'string' && /^[a-f0-9]{24}$/.test(v) ? new ObjectId(v) : null);
const iso = (d) => new Date(d).toISOString();

export function createImportService({
  client,
  db,
  storage,
  inventory,
  priceRules,
  productService,
  ledger,
  books,
  drafts,
  geography,
  clock = () => new Date(),
}) {
  const jobs = db.collection(IMPORT_JOBS);
  const assets = db.collection('fileAssets');
  const products = db.collection(PRODUCTS);
  const units = db.collection(UNITS);
  const movements = db.collection('inventoryMovements');

  const audit = (action, job, actor, ctx, before, after, reason = null) =>
    appendAuditEvent(
      db,
      {
        actorUserId: String(actor.id),
        actorRole: actor.role,
        actorName: actor.fullName ?? null,
        action,
        module: 'imports',
        targetType: 'importJob',
        targetId: String(job._id),
        before,
        after,
        ip: ctx.ip ?? null,
        requestId: ctx.requestId,
        reason,
      },
      { clock },
    );

  const toResource = (j, { withToken = false } = {}) => ({
    id: String(j._id),
    type: j.importType,
    importType: j.importType,
    fileAssetId: String(j.fileAssetId),
    status: j.status,
    ...(j.rowCount !== undefined ? { rowCount: j.rowCount, validRows: j.validRows, rejectedRows: j.rejectedRows } : {}),
    ...(j.committedRows !== undefined ? { committedRows: j.committedRows } : {}),
    createdAt: iso(j.createdAt),
    canRollBack: canRollBack(j),
    ...(j.rolledBackAt ? { rolledBackAt: iso(j.rolledBackAt), rolledBackRows: j.rolledBackRows, keptRows: j.keptRows } : {}),
    ...(j.completedAt ? { completedAt: iso(j.completedAt) } : {}),
    ...(j.errors?.length ? { errors: j.errors } : {}),
    ...(withToken ? { validationToken: withToken } : {}),
  });

  async function loadJob(id) {
    const _id = oidOf(id);
    const job = _id ? await jobs.findOne({ _id }) : null;
    if (!job) throw notFound();
    return job;
  }

  // Each row of a price file is one price, or one quantity slab of a price. Rows of one rule pass or fail together.
  async function checkPrices(records, reject) {
    const now = clock();
    const passed = [];
    for (const r of records) {
      const res = checkPriceRow(r, now);
      if (res.ok) passed.push({ ...r, ...res.value });
      else reject(r.line, res.field, res.code);
    }
    const inSet = (list) => ({ $in: [...new Set(list.filter(Boolean))] });
    const found = await products.find({ sku: inSet(passed.map((r) => r.sku)) }).toArray();
    const bySku = new Map(found.map((p) => [p.sku, p]));
    const pins = await db
      .collection(GEO_NODES)
      .find({ type: 'PIN_CODE', active: true, code: inSet(passed.map((r) => r.pinCode)) })
      .toArray();
    const byPin = new Map(pins.map((n) => [n.code, n]));
    const classRows = await db
      .collection(PRICING_CLASSES)
      .find({ code: inSet(passed.map((r) => r.pricingClass)) })
      .toArray();
    const byClass = new Map(classRows.map((c) => [c.code, c]));
    const valid = [];
    for (const { rows, problem } of groupPriceRows(passed)) {
      const head = rows[0];
      const refuse = (field, code) => {
        for (const r of rows) reject(r.line, field, code);
      };
      if (problem) {
        refuse(problem.field, problem.code);
        continue;
      }
      const product = bySku.get(head.sku);
      if (!product) {
        refuse('sku', 'PRODUCT_NOT_FOUND');
        continue;
      }
      let variantId = null;
      if (head.variantCode !== '') {
        const v = product.variants.find((x) => x.code === head.variantCode && x.isActive);
        if (!v) {
          refuse('variantCode', product.variants.length ? 'VARIANT_NOT_FOUND_OR_INACTIVE' : 'PRODUCT_HAS_NO_VARIANTS');
          continue;
        }
        variantId = String(v._id);
      }
      const pin = byPin.get(head.pinCode);
      if (!pin) {
        refuse('pinCode', 'PIN_CODE_NOT_FOUND_OR_INACTIVE');
        continue;
      }
      const cls = head.pricingClass === '' ? null : byClass.get(head.pricingClass);
      if (cls === undefined) {
        refuse('pricingClass', 'PRICING_CLASS_NOT_FOUND_OR_INACTIVE');
        continue;
      }
      const spec = {
        productId: String(product._id),
        ...(variantId ? { variantId } : {}),
        customerType: head.customerType,
        pinCodeId: String(pin._id),
        ...(cls ? { pricingClassId: String(cls._id) } : {}),
        unitCode: product.unitCode,
        ...(head.minQuantity === ''
          ? { unitPricePaise: head.paise }
          : {
              quantitySlabs: rows.map((r) => ({
                minimumQuantity: r.minQuantity,
                ...(r.maxQuantity === '' ? {} : { maximumQuantity: r.maxQuantity }),
                unitPricePaise: r.paise,
              })),
            }),
        ...(head.effectiveFrom ? { effectiveFrom: head.effectiveFrom } : {}),
      };
      const code = await priceRules.importProblem({
        ...spec,
        effectiveFrom: spec.effectiveFrom ?? new Date(now.getTime() + 60_000).toISOString(),
      });
      if (code) {
        refuse('price', code);
        continue;
      }
      valid.push({ line: head.line, count: rows.length, spec });
    }
    return valid;
  }

  // Each row of a product file is one new draft product. Codes are looked up; nothing that is named but unknown is skipped.
  async function checkProducts(records, reject) {
    const passed = [];
    for (const r of records) {
      const res = checkProductRow(r);
      if (res.ok) passed.push({ line: r.line, ...res.value });
      else reject(r.line, res.field, res.code);
    }
    const inSet = (list) => ({ $in: [...new Set(list)] });
    const [existing, categories, unitRows, pins] = await Promise.all([
      products.find({ sku: inSet(passed.map((r) => r.sku)) }, { projection: { sku: 1 } }).toArray(),
      db
        .collection(CATEGORIES)
        .find({ code: inSet(passed.map((r) => r.categoryCode)) })
        .toArray(),
      units.find({ code: inSet(passed.map((r) => r.unitCode)) }).toArray(),
      db
        .collection(GEO_NODES)
        .find({ type: 'PIN_CODE', active: true, code: inSet(passed.flatMap((r) => r.pinCodes)) })
        .toArray(),
    ]);
    const taken = new Set(existing.map((p) => p.sku));
    const byCategory = new Map(categories.filter((c) => c.status !== 'INACTIVE').map((c) => [c.code, c]));
    const byUnit = new Map(unitRows.filter((u) => u.isActive).map((u) => [u.code, u]));
    const byPin = new Map(pins.map((n) => [n.code, n]));
    const seen = new Set();
    const valid = [];
    for (const r of passed) {
      const refuse = (field, code) => reject(r.line, field, code);
      if (seen.has(r.sku)) {
        refuse('sku', 'DUPLICATE_IN_FILE');
        continue;
      }
      seen.add(r.sku);
      if (taken.has(r.sku)) refuse('sku', 'SKU_IN_USE');
      else if (!byCategory.has(r.categoryCode)) refuse('categoryCode', 'CATEGORY_NOT_FOUND');
      else if (!byUnit.has(r.unitCode)) refuse('unitCode', 'UNIT_NOT_FOUND');
      else if (!r.pinCodes.every((p) => byPin.has(p))) refuse('pinCodes', 'PIN_CODE_NOT_FOUND_OR_INACTIVE');
      else {
        const spec = {
          ...r.body,
          categoryId: String(byCategory.get(r.categoryCode)._id),
          unitId: String(byUnit.get(r.unitCode)._id),
          serviceability: { ...r.body.serviceability, pinCodeIds: r.pinCodes.map((p) => String(byPin.get(p)._id)) },
        };
        // the same rules the product form is held to
        const checkedSpec = productRules.checkProduct(spec);
        if (!checkedSpec.ok) refuse(checkedSpec.field, checkedSpec.reason);
        else valid.push({ line: r.line, sku: r.sku, spec });
      }
    }
    return valid;
  }

  // Each row of a statement file is the opening balance of one delivery address. A dry run creates no statement.
  async function checkLedgers(records, reject) {
    const now = clock();
    const passed = [];
    for (const r of records) {
      const res = checkLedgerRow(r, now);
      if (res.ok) passed.push({ ...r, ...res.value });
      else reject(r.line, res.field, res.code);
    }
    const users = await db
      .collection('users')
      .find({ principalType: 'CUSTOMER', emailKey: { $in: [...new Set(passed.map((r) => r.email))] } }, { projection: { emailKey: 1 } })
      .toArray();
    const byEmail = new Map(users.map((u) => [u.emailKey, u]));
    const addresses = await db
      .collection(CUSTOMER_ADDRESSES)
      .find({ customerUserId: { $in: users.map((u) => u._id) }, isActive: true })
      .toArray();
    const seen = new Set();
    const valid = [];
    for (const r of passed) {
      const refuse = (field, code) => reject(r.line, field, code);
      const user = byEmail.get(r.email);
      if (!user) {
        refuse('email', 'CUSTOMER_NOT_FOUND');
        continue;
      }
      const wanted = r.addressLabel.toLowerCase();
      const matches = addresses.filter(
        (a) =>
          String(a.customerUserId) === String(user._id) &&
          a.pinCode === r.pinCode &&
          (wanted === '' || (a.label ?? '').toLowerCase() === wanted),
      );
      if (matches.length !== 1) {
        refuse(matches.length ? 'addressLabel' : 'pinCode', matches.length ? 'ADDRESS_LABEL_NEEDED' : 'ADDRESS_NOT_FOUND');
        continue;
      }
      const address = matches[0];
      if (seen.has(String(address._id))) {
        refuse('email', 'DUPLICATE_IN_FILE');
        continue;
      }
      seen.add(String(address._id));
      const account = await db.collection(LEDGER_ACCOUNTS).findOne({ customerUserId: user._id, addressId: address._id });
      if (account && (await db.collection(LEDGER_ENTRIES).findOne({ sourceType: 'OPENING', sourceId: String(account._id) }))) {
        refuse('email', 'OPENING_BALANCE_EXISTS');
        continue;
      }
      valid.push({
        line: r.line,
        customerUserId: String(user._id),
        addressId: String(address._id),
        amountPaise: r.paise,
        side: r.side,
        effectiveDate: r.asOfDate,
        note: r.note,
      });
    }
    return valid;
  }

  // Each row is the opening balance of one supplier. A dry run adds no supplier.
  async function checkSuppliers(records, reject) {
    const now = clock();
    const passed = [];
    for (const r of records) {
      const res = checkSupplierRow(r, now);
      if (res.ok) passed.push({ ...r, ...res.value });
      else reject(r.line, res.field, res.code);
    }
    const state = await books.supplierState(passed.map((r) => r.supplier));
    const seen = new Set();
    const valid = [];
    let room = state.room;
    for (const r of passed) {
      const nameKey = r.supplier.toLowerCase();
      if (seen.has(nameKey)) reject(r.line, 'supplier', 'DUPLICATE_IN_FILE');
      else if (state.opened.has(nameKey)) reject(r.line, 'supplier', 'OPENING_BALANCE_EXISTS');
      else if (!state.existing.has(nameKey) && room < 1) reject(r.line, 'supplier', 'STATEMENT_LIMIT_REACHED');
      else {
        if (!state.existing.has(nameKey)) room -= 1;
        valid.push({
          line: r.line,
          supplier: r.supplier,
          amountPaise: r.paise,
          side: r.side,
          effectiveDate: r.asOfDate,
          note: r.note,
        });
      }
      seen.add(nameKey);
    }
    return valid;
  }

  // The place a PIN code stands for: the master holds each PIN code once (D-0103), under one village or city. null when not served.
  async function placeOfPin(code) {
    const nodes = db.collection(GEO_NODES);
    const chain = [await nodes.findOne({ type: 'PIN_CODE', code })];
    while (chain[0]?.parentId) chain.unshift(await nodes.findOne({ _id: chain[0].parentId }));
    if (chain.length !== 5 || chain.includes(null)) return null;
    const [stateId, districtId, talukaId, villageCityId, pinCodeId] = chain.map((n) => String(n._id));
    const ids = { stateId, districtId, talukaId, villageCityId, pinCodeId };
    // a switched-off place anywhere in the chain means the area is not served
    return (await geography.resolveServiceableAddress(ids)) === null ? null : ids;
  }

  async function checkCustomers(records, reject) {
    const passed = [];
    for (const r of records) {
      const res = checkCustomerRow(r);
      if (res.ok) passed.push({ line: r.line, pinCode: r.pinCode, ...res.value });
      else reject(r.line, res.field, res.code);
    }
    const places = new Map();
    for (const code of new Set(passed.map((r) => r.pinCode))) places.set(code, await placeOfPin(code));
    const accounts = await db
      .collection('users')
      .find(
        { $or: [{ emailKey: { $in: passed.map((r) => r.emailKey) } }, { mobileKey: { $in: passed.map((r) => r.mobileKey) } }] },
        { projection: { emailKey: 1, mobileKey: 1 } },
      )
      .toArray();
    const emails = new Set(accounts.map((u) => u.emailKey));
    const mobiles = new Set(accounts.map((u) => u.mobileKey));
    const seenEmails = new Set();
    const seenMobiles = new Set();
    const valid = [];
    for (const r of passed) {
      const refuse = (field, code) => reject(r.line, field, code);
      const place = places.get(r.pinCode);
      if (emails.has(r.emailKey)) refuse('email', 'ACCOUNT_EXISTS');
      else if (mobiles.has(r.mobileKey)) refuse('mobile', 'ACCOUNT_EXISTS');
      else if (seenEmails.has(r.emailKey)) refuse('email', 'DUPLICATE_IN_FILE');
      else if (seenMobiles.has(r.mobileKey)) refuse('mobile', 'DUPLICATE_IN_FILE');
      else if (!place) refuse('pinCode', 'PIN_CODE_NOT_FOUND_OR_INACTIVE');
      else {
        seenEmails.add(r.emailKey);
        seenMobiles.add(r.mobileKey);
        valid.push({
          line: r.line,
          body: {
            customerData: r.customerData,
            requestedCustomerTypes: r.requestedCustomerTypes,
            address: { ...r.address, ...place },
            marketingPinCodeId: place.pinCodeId,
          },
        });
      }
    }
    return valid;
  }

  // The personal details of a customer file are not kept once the drafts exist.
  async function forgetFile(job) {
    const asset = await assets.findOne({ _id: job.fileAssetId });
    if (asset?.storageKey) await storage.remove('assets', asset.storageKey);
  }

  async function postLedgerRow(r, { job, key, reason, actor, ip, requestId }) {
    const address = await db
      .collection(CUSTOMER_ADDRESSES)
      .findOne({ _id: new ObjectId(r.addressId), customerUserId: new ObjectId(r.customerUserId), isActive: true });
    // removed since the file was checked
    if (!address) throw conflict('ADDRESS_NOT_FOUND', 'The delivery address is no longer there.');
    const account = await ledgerAccountOf(db, {
      customerUserId: address.customerUserId,
      addressId: address._id,
      pinCodeId: address.pinCodeId ?? null,
      pinCode: address.pinCode ?? null,
      at: clock(),
    });
    const id = String(account._id);
    await ledger.openingBalance({
      actor,
      id,
      body: {
        accountId: id,
        amountPaise: r.amountPaise,
        side: r.side,
        effectiveDate: r.effectiveDate,
        reason: r.note || `${reason} (line ${r.line}, job ${job._id})`.slice(0, 500),
      },
      idempotencyKey: key,
      ip,
      requestId,
    });
  }

  return Object.freeze({
    async list({ query }) {
      const limit = parseLimit(query.limit);
      const filter = {};
      if (query.cursor !== undefined) {
        const c = oidOf(query.cursor);
        if (!c) throw validation([{ path: 'cursor', message: 'CURSOR_NOT_VALID' }]);
        filter._id = { $lt: c };
      }
      const rows = await jobs
        .find(filter)
        .sort({ _id: -1 })
        .limit(limit + 1)
        .toArray();
      const items = rows.slice(0, limit).map((j) => toResource(j));
      return { items, nextCursor: rows.length > limit ? String(rows[limit - 1]._id) : null };
    },

    async get({ id }) {
      const job = await loadJob(id);
      return { data: toResource(job) };
    },

    async create({ actor, body, idempotencyKey, ip, requestId }) {
      const idem = parseIdempotencyKey(idempotencyKey);
      if (!IMPORT_TYPES.includes(body.importType)) throw validation([{ path: 'importType', message: 'IMPORT_TYPE_NOT_KNOWN' }]);
      if (body.dryRun !== undefined && body.dryRun !== true) throw validation([{ path: 'dryRun', message: 'DRY_RUN_REQUIRED' }]);
      if (!IMPORT_TYPES_BUILT.includes(body.importType))
        throw new ApiError(422, 'IMPORT_TYPE_NOT_AVAILABLE', 'Not available', 'This kind of import is not built yet.', {
          meta: { errors: [{ path: 'importType', message: 'IMPORT_TYPE_NOT_AVAILABLE' }] },
        });
      const assetId = oidOf(body.fileAssetId);
      if (!assetId) throw validation([{ path: 'fileAssetId', message: 'ID_NOT_VALID' }]);
      const asset = await assets.findOne({ _id: assetId });
      // A file the person did not upload looks the same as one that does not exist.
      if (!asset || asset.purpose !== 'IMPORT_FILE' || String(asset.ownerId) !== String(actor.id)) throw notFound();
      if (asset.status !== 'AVAILABLE') throw conflict('FILE_NOT_AVAILABLE', 'The file has not been checked and accepted yet.');
      try {
        const result = await executeIdempotent(
          { client, db },
          { scope: `post_admin_imports:${actor.id}`, key: idem, requestHash: requestHash({ operationId: 'post_admin_imports', body }) },
          async (session) => {
            const at = clock();
            const doc = {
              importType: body.importType,
              fileAssetId: assetId,
              createdBy: new ObjectId(String(actor.id)),
              status: 'UPLOADED',
              version: 1,
              createdAt: at,
              updatedAt: at,
            };
            const { insertedId } = await jobs.insertOne(doc, { session });
            await audit('IMPORT_CREATED', { _id: insertedId }, actor, { ip, requestId }, null, {
              importType: doc.importType,
              fileAssetId: String(assetId),
            });
            return { status: 202, body: toResource({ ...doc, _id: insertedId }) };
          },
          { clock },
        );
        return { status: result.status, data: result.body };
      } catch (err) {
        if (err?.code === 11000) throw conflict('FILE_ALREADY_USED', 'This file already belongs to an import job.');
        throw err;
      }
    },

    async validate({ id, actor, body, ip, requestId }) {
      if (!body || typeof body !== 'object') throw validation([{ path: 'mapping', message: 'FIELD_REQUIRED' }]);
      if (body.dryRun !== undefined && body.dryRun !== true) throw validation([{ path: 'dryRun', message: 'DRY_RUN_REQUIRED' }]);
      const job = await loadJob(id);
      const now = clock();
      // One validation at a time; a crashed one can be taken over after the lock time.
      const claimed = await jobs.findOneAndUpdate(
        {
          _id: job._id,
          status: { $in: ['UPLOADED', 'VALIDATED', 'FAILED', 'VALIDATING'] },
          $or: [{ lockUntil: null }, { lockUntil: { $lte: now } }, { lockUntil: { $exists: false } }],
        },
        { $set: { status: 'VALIDATING', lockUntil: new Date(now.getTime() + LOCK_MS), updatedAt: now }, $inc: { version: 1 } },
        { returnDocument: 'after' },
      );
      if (!claimed) {
        if (job.status === 'COMMITTED' || job.status === 'ROLLED_BACK')
          throw conflict('IMPORT_ALREADY_COMMITTED', 'This import has already been posted.');
        throw conflict('IMPORT_BUSY', 'This import is being checked or posted right now. Try again in a moment.');
      }
      const finish = async (set, unset = {}) => {
        const done = await jobs.findOneAndUpdate(
          { _id: job._id },
          {
            $set: { ...set, lockUntil: null, updatedAt: clock() },
            ...(Object.keys(unset).length ? { $unset: unset } : {}),
            $inc: { version: 1 },
          },
          { returnDocument: 'after' },
        );
        return done;
      };
      const failFile = async (code) => {
        const done = await finish({
          status: 'FAILED',
          rowCount: 0,
          validRows: 0,
          rejectedRows: 0,
          errors: [{ line: 0, code }],
          rows: [],
          tokenHash: null,
        });
        await audit('IMPORT_VALIDATED', done, actor, { ip, requestId }, null, { status: 'FAILED', code });
        return { status: 200, data: toResource(done) };
      };
      try {
        const asset = await assets.findOne({ _id: claimed.fileAssetId });
        if (!asset || asset.status !== 'AVAILABLE' || !asset.storageKey) return failFile('FILE_NOT_AVAILABLE');
        let buffer;
        try {
          buffer = await storage.read('assets', asset.storageKey, { maxBytes: FILE_MAX_BYTES });
        } catch (err) {
          if (err instanceof StorageError) return failFile('FILE_NOT_READABLE');
          throw err;
        }
        let text;
        try {
          text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
        } catch {
          return failFile('FILE_NOT_UTF8');
        }
        let records;
        try {
          records = geographyRules.parseCsv(text).filter((r) => !(r.cells.length === 1 && r.cells[0].trim() === ''));
        } catch (err) {
          if (err instanceof geographyRules.CsvError) return failFile(err.code);
          throw err;
        }
        if (records.length === 0) return failFile('FILE_EMPTY');
        const [head, ...body_] = records;
        if (body_.length === 0) return failFile('NO_ROWS');
        if (body_.length > OPENING_STOCK_MAX_ROWS) return failFile('TOO_MANY_ROWS');
        const isPrices = claimed.importType === 'PRICES';
        const isProducts = claimed.importType === 'PRODUCTS';
        const isLedger = claimed.importType === 'LEDGER_OPENING';
        const isSupplier = claimed.importType === 'SUPPLIER_OPENING';
        const isCustomers = claimed.importType === 'CUSTOMERS';
        let mapped;
        if (isPrices) mapped = checkMapping(body.mapping, head.cells, PRICE_FIELDS, PRICE_REQUIRED_FIELDS);
        else if (isProducts) mapped = checkMapping(body.mapping, head.cells, PRODUCT_FIELDS, PRODUCT_REQUIRED_FIELDS);
        else if (isLedger) mapped = checkMapping(body.mapping, head.cells, LEDGER_FIELDS, LEDGER_REQUIRED_FIELDS);
        else if (isSupplier) mapped = checkMapping(body.mapping, head.cells, SUPPLIER_FIELDS, SUPPLIER_REQUIRED_FIELDS);
        else if (isCustomers) mapped = checkMapping(body.mapping, head.cells, CUSTOMER_FIELDS, CUSTOMER_REQUIRED_FIELDS);
        else mapped = checkMapping(body.mapping, head.cells);
        if (!mapped.ok) {
          await finish({ status: claimed.status === 'VALIDATING' ? job.status : 'UPLOADED' });
          throw validation(mapped.errors);
        }
        const errors = [];
        let rejected = 0;
        const reject = (line, field, code) => {
          rejected += 1;
          if (errors.length < MAX_ERRORS) errors.push({ line, field, code });
        };
        let read = readRow;
        if (isPrices) read = readPriceRow;
        else if (isProducts) read = readProductRow;
        else if (isLedger) read = readLedgerRow;
        else if (isSupplier) read = readSupplierRow;
        else if (isCustomers) read = readCustomerRow;
        const rowTexts = body_.map((r) => ({ line: r.line, ...read(r.cells, mapped.columns) }));
        let valid = [];
        if (isPrices) {
          valid = await checkPrices(rowTexts, reject);
          errors.sort((x, y) => x.line - y.line);
        } else if (isProducts) {
          valid = await checkProducts(rowTexts, reject);
          errors.sort((x, y) => x.line - y.line);
        } else if (isLedger) {
          valid = await checkLedgers(rowTexts, reject);
          errors.sort((x, y) => x.line - y.line);
        } else if (isSupplier) {
          valid = await checkSuppliers(rowTexts, reject);
          errors.sort((x, y) => x.line - y.line);
        } else if (isCustomers) {
          valid = await checkCustomers(rowTexts, reject);
          errors.sort((x, y) => x.line - y.line);
        } else {
          const skus = [...new Set(rowTexts.map((r) => r.sku).filter(Boolean))];
          const found = await products.find({ sku: { $in: skus } }).toArray();
          const bySku = new Map(found.map((p) => [p.sku, p]));
          const unitCodes = [...new Set(found.map((p) => p.unitCode))];
          const precisionOf = new Map((await units.find({ code: { $in: unitCodes } }).toArray()).map((u) => [u.code, u.precision ?? 0]));
          const posted = await movements
            .find(
              { movementType: 'OPENING_BALANCE', productId: { $in: found.map((p) => p._id) } },
              { projection: { productId: 1, variantId: 1 } },
            )
            .toArray();
          const postedKeys = new Set(posted.map((m) => `${m.productId}|${m.variantId ?? ''}`));
          const seen = new Set();
          for (const r of rowTexts) {
            const product = bySku.get(r.sku) ?? null;
            const res = checkRow(r, product, product ? (precisionOf.get(product.unitCode) ?? 0) : 0);
            if (!res.ok) {
              reject(r.line, res.field, res.code);
              continue;
            }
            const key = `${res.value.productId}|${res.value.variantId ?? ''}`;
            if (seen.has(key)) {
              reject(r.line, 'sku', 'DUPLICATE_IN_FILE');
              continue;
            }
            seen.add(key);
            if (postedKeys.has(key)) {
              reject(r.line, 'sku', 'OPENING_BALANCE_ALREADY_POSTED');
              continue;
            }
            valid.push({ line: r.line, ...res.value });
          }
        }
        const validRows = isPrices ? valid.reduce((n, r) => n + r.count, 0) : valid.length;
        const token = randomToken();
        const done = await finish({
          status: 'VALIDATED',
          rowCount: rowTexts.length,
          validRows,
          rejectedRows: rejected,
          errors,
          rows: valid,
          tokenHash: sha256Hex(token),
          validatedAt: clock(),
        });
        await audit('IMPORT_VALIDATED', done, actor, { ip, requestId }, null, {
          status: 'VALIDATED',
          rowCount: rowTexts.length,
          validRows,
          rejectedRows: rejected,
        });
        return { status: 200, data: toResource(done, { withToken: token }) };
      } catch (err) {
        // Anything unexpected leaves the job usable again.
        await jobs
          .updateOne({ _id: job._id, status: 'VALIDATING' }, { $set: { status: 'FAILED', lockUntil: null, updatedAt: clock() } })
          .catch(() => {});
        throw err;
      }
    },

    async commit({ id, actor, body, idempotencyKey, ip, requestId }) {
      parseIdempotencyKey(idempotencyKey);
      if (!body || body.confirmed !== true) throw validation([{ path: 'confirmed', message: 'MUST_BE_TRUE' }]);
      if (typeof body.validationToken !== 'string' || body.validationToken.length < 16 || body.validationToken.length > 512)
        throw validation([{ path: 'validationToken', message: 'TOKEN_NOT_VALID' }]);
      if (body.reason !== undefined && (typeof body.reason !== 'string' || body.reason.trim().length < 3 || body.reason.length > 500))
        throw validation([{ path: 'reason', message: 'REASON_LENGTH' }]);
      const job = await loadJob(id);
      // A committed job answers the same again, so a retry after a lost answer is safe.
      if (job.status === 'COMMITTED') return { status: 200, data: toResource(job) };
      if (job.status !== 'VALIDATED' || !job.tokenHash)
        throw conflict('IMPORT_NOT_VALIDATED', 'The file must be validated before it is posted.');
      if (!constantTimeEqual(sha256Hex(body.validationToken), job.tokenHash))
        throw conflict('VALIDATION_TOKEN_INVALID', 'The validation token does not match. Validate the file again.');
      const now = clock();
      const claimed = await jobs.findOneAndUpdate(
        {
          _id: job._id,
          status: 'VALIDATED',
          tokenHash: job.tokenHash,
          $or: [{ lockUntil: null }, { lockUntil: { $lte: now } }, { lockUntil: { $exists: false } }],
        },
        {
          $set: { lockUntil: new Date(now.getTime() + LOCK_MS), updatedAt: now },
          // an empty list marks a job whose records are written down, so that it can be undone
          ...(UNDOABLE.includes(job.importType) ? { $push: { createdRecords: { $each: [] } } } : {}),
        },
        { returnDocument: 'after' },
      );
      if (!claimed) throw conflict('IMPORT_BUSY', 'This import is being posted right now. Try again in a moment.');
      const names = {
        PRICES: 'Price import',
        PRODUCTS: 'Product import',
        LEDGER_OPENING: 'Opening balance import',
        SUPPLIER_OPENING: 'Supplier opening balance import',
        CUSTOMERS: 'Customer import',
      };
      const label = names[job.importType] ?? 'Opening stock import';
      const reason = body.reason?.trim() ?? `${label} ${job._id}`;
      const errors = [...(job.errors ?? [])];
      let committed = 0;
      let rejected = job.rejectedRows ?? 0;
      try {
        const isPrices = claimed.importType === 'PRICES';
        const isProducts = claimed.importType === 'PRODUCTS';
        const posted = new Set(claimed.postedSkus ?? []);
        for (const r of claimed.rows) {
          const key = `imp-${job._id}-${r.line}`;
          try {
            if (claimed.importType === 'LEDGER_OPENING') await postLedgerRow(r, { job, key, reason, actor, ip, requestId });
            else if (claimed.importType === 'SUPPLIER_OPENING')
              await books.importSupplierOpening({
                actor,
                name: r.supplier,
                amountPaise: r.amountPaise,
                side: r.side,
                effectiveDate: r.effectiveDate,
                note: r.note || `${reason} (line ${r.line})`.slice(0, 500),
                key,
                ip,
                requestId,
              });
            else if (claimed.importType === 'CUSTOMERS') {
              if (!posted.has(String(r.line)))
                await drafts.create({
                  body: r.body,
                  actor,
                  ip,
                  requestId,
                  within: (session, id) =>
                    jobs.updateOne(
                      { _id: job._id },
                      { $push: { postedSkus: String(r.line), createdRecords: { line: r.line, id, count: 1 } } },
                      { session },
                    ),
                });
            } else if (isPrices) {
              const made = await priceRules.importPublished({ spec: r.spec, reason, key, actor, ip, requestId });
              await jobs.updateOne(
                { _id: job._id },
                { $addToSet: { createdRecords: { line: r.line, id: new ObjectId(made.body.ruleId), count: r.count ?? 1 } } },
              );
            } else if (isProducts) {
              if (!posted.has(r.sku))
                await productService.create({
                  body: r.spec,
                  actor,
                  ip,
                  requestId,
                  within: (session, id) =>
                    jobs.updateOne(
                      { _id: job._id },
                      { $push: { postedSkus: r.sku, createdRecords: { line: r.line, id, count: 1 } } },
                      { session },
                    ),
                });
            } else
              await inventory.openingBalance({
                body: {
                  productId: r.productId,
                  ...(r.variantId ? { variantId: r.variantId } : {}),
                  unitCode: r.unitCode,
                  quantity: r.quantity,
                  source: 'OPENING_BALANCE',
                  reason,
                  reference: `IMPORT:${job._id}:${r.line}`,
                },
                actor,
                idempotencyKey: key,
                ip,
                requestId,
              });
            committed += r.count ?? 1;
          } catch (err) {
            if (!(err instanceof ApiError) || err.code === 'LOCATION_NOT_VALIDATED') throw err;
            rejected += r.count ?? 1;
            // a blocked publish carries its reason; the code alone would not say what to fix
            const code = err.meta?.errors?.[0]?.message;
            if (errors.length < MAX_ERRORS) {
              const fields = { LEDGER_OPENING: 'email', SUPPLIER_OPENING: 'supplier', PRICES: 'price', CUSTOMERS: 'email' };
              const field = fields[claimed.importType] ?? 'sku';
              errors.push({ line: r.line, field, code: (isPrices || isProducts) && code ? code : err.code });
            }
          }
        }
        const done = await jobs.findOneAndUpdate(
          { _id: job._id },
          {
            $set: {
              status: 'COMMITTED',
              committedRows: committed,
              rejectedRows: rejected,
              errors,
              completedAt: clock(),
              lockUntil: null,
              tokenHash: null,
              ...(claimed.importType === 'CUSTOMERS' ? { rows: [] } : {}),
              updatedAt: clock(),
            },
            $inc: { version: 1 },
          },
          { returnDocument: 'after' },
        );
        await audit(
          'IMPORT_COMMITTED',
          done,
          actor,
          { ip, requestId },
          { status: 'VALIDATED' },
          { status: 'COMMITTED', committedRows: committed, rejectedRows: rejected },
          reason,
        );
        if (claimed.importType === 'CUSTOMERS') await forgetFile(claimed);
        return { status: 200, data: toResource(done) };
      } catch (err) {
        // Rows already posted stay posted; a later commit replays them harmlessly and posts the rest.
        await jobs.updateOne({ _id: job._id, status: 'VALIDATED' }, { $set: { lockUntil: null, updatedAt: clock() } }).catch(() => {});
        throw err;
      }
    },

    // Undoes what a committed product, price or customer import made, leaving in place whatever has been used since. It can be run
    // again, for instance after ending the prices that kept a product.
    async rollback({ id, actor, body, idempotencyKey, ip, requestId }) {
      parseIdempotencyKey(idempotencyKey);
      if (!body || body.confirmed !== true) throw validation([{ path: 'confirmed', message: 'MUST_BE_TRUE' }]);
      const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
      if (reason.length < 3 || reason.length > 500) throw validation([{ path: 'reason', message: 'REASON_LENGTH' }]);
      const job = await loadJob(id);
      if (!UNDOABLE.includes(job.importType))
        throw conflict(
          'ROLLBACK_NOT_AVAILABLE',
          'Stock and statement entries are never removed. Correct them with a stock adjustment or a statement correction.',
        );
      if (!['COMMITTED', 'ROLLED_BACK'].includes(job.status)) throw conflict('IMPORT_NOT_COMMITTED', 'Nothing has been posted to undo.');
      if (!job.createdRecords) throw conflict('ROLLBACK_NOT_AVAILABLE', 'This import was posted before undoing was possible.');
      // Everything already undone: a retry after a lost answer gets the same answer.
      if (job.createdRecords.length === 0) return { status: 200, data: toResource(job) };
      const now = clock();
      const claimed = await jobs.findOneAndUpdate(
        { _id: job._id, $or: [{ lockUntil: null }, { lockUntil: { $lte: now } }, { lockUntil: { $exists: false } }] },
        { $set: { lockUntil: new Date(now.getTime() + LOCK_MS), updatedAt: now } },
        { returnDocument: 'after' },
      );
      if (!claimed) throw conflict('IMPORT_BUSY', 'This import is being posted or undone right now. Try again in a moment.');
      const undo = async (r) => {
        const who = { actor, ip, requestId };
        if (claimed.importType === 'PRODUCTS') return productService.removeUnused({ id: r.id, reason, ...who });
        if (claimed.importType === 'CUSTOMERS') return drafts.removeUnused({ userId: r.id, ...who });
        await priceRules.withdraw({ ruleId: r.id, reason, ...who });
        return null; // a price already ended or cancelled needs nothing more
      };
      try {
        let undone = 0;
        let kept = 0;
        const problems = [];
        for (const r of claimed.createdRecords) {
          const code = await undo(r);
          if (code) {
            kept += r.count;
            problems.push({ line: r.line, field: 'rollback', code });
          } else {
            undone += r.count;
            await jobs.updateOne({ _id: job._id }, { $pull: { createdRecords: { id: r.id } }, $inc: { rolledBackRows: r.count } });
          }
        }
        const errors = [...(claimed.errors ?? []).filter((e) => e.field !== 'rollback'), ...problems].slice(0, MAX_ERRORS);
        const everUndone = (claimed.rolledBackRows ?? 0) + undone > 0;
        const done = await jobs.findOneAndUpdate(
          { _id: job._id },
          {
            $set: {
              // a job from which nothing could be removed stays as committed
              status: everUndone ? 'ROLLED_BACK' : 'COMMITTED',
              rolledBackRows: (claimed.rolledBackRows ?? 0) + undone,
              keptRows: kept,
              errors,
              rolledBackAt: clock(),
              lockUntil: null,
              updatedAt: clock(),
            },
            $inc: { version: 1 },
          },
          { returnDocument: 'after' },
        );
        await audit('IMPORT_ROLLED_BACK', done, actor, { ip, requestId }, null, { rolledBackRows: undone, keptRows: kept }, reason);
        return { status: 200, data: toResource(done) };
      } catch (err) {
        // What was undone stays undone; running it again carries on from there.
        await jobs.updateOne({ _id: job._id }, { $set: { lockUntil: null, updatedAt: clock() } }).catch(() => {});
        throw err;
      }
    },
  });
}
