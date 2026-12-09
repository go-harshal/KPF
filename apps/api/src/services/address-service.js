// The signed-in customer's own addresses: the four /customers/me/addresses operations (D-0109).
//
//  - Every read and write names the customer by `user._id` from the session, never by anything in the request, so one customer
//    can never reach another's address. The router has already checked ownership of `{id}` (the engine's `owned` rule).
//  - A new address must lie inside the ACTIVE service geography (the same check as registration). The PIN code and the place
//    names are copied into the row, so a later change to the master never rewrites an address (Blueprint 5.3.4).
//  - The contract's PATCH has no geography fields: an address never moves to another PIN code; add a new one instead.
//  - Removing an address only deactivates it (the row stays, because an order may name it later). The last active address cannot
//    be removed, and removing the default promotes the oldest other one.
//  - There is no If-Match on these operations in the contract, so a concurrent edit is last-write-wins on a field. Every write is
//    made under a short lock on the customer's profile row so the "one default, at most N addresses" rules hold under concurrency.
import { ObjectId } from 'mongodb';
import { ApiError, addressRules as rules } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { CUSTOMER_ADDRESSES, CUSTOMER_PROFILES } from '../db/customers.js';
import { runInTransaction } from '../db/transaction.js';
import { etagFor } from '../db/version.js';
import { toAddressResource } from './onboarding-service.js';

const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const validation = (errors) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', { meta: { errors } });
const objectIdOf = (v) => (typeof v === 'string' && ObjectId.isValid(v) && String(new ObjectId(v)) === v ? new ObjectId(v) : null);
const ID_KEYS = ['stateId', 'districtId', 'talukaId', 'villageCityId', 'pinCodeId'];

export function createAddressService({ client, db, clock = () => new Date(), geography }) {
  const profiles = db.collection(CUSTOMER_PROFILES);
  const addresses = db.collection(CUSTOMER_ADDRESSES);

  // Serialises this customer's address writes: two writes on the same row conflict, and the transaction retries one of them.
  const lock = (userId, at, session) => profiles.updateOne({ userId }, { $set: { addressLockAt: at } }, { session });
  const activeOf = (userId, session) =>
    addresses.find({ customerUserId: userId, isActive: true }, { session }).sort({ createdAt: 1, _id: 1 }).toArray();

  const audit = (action, user, id, before, after, { ip, requestId }, session) =>
    appendAuditEvent(
      db,
      {
        actorUserId: String(user._id),
        actorRole: 'CUSTOMER',
        actorName: user.fullName,
        action,
        module: 'customers',
        targetType: 'customerAddress',
        targetId: String(id),
        before,
        after,
        ip: ip ?? null,
        requestId,
        reason: null,
      },
      { session, clock },
    );
  const snapshot = (a) => ({
    addressLine1: a.addressLine1,
    pinCode: a.pinCode,
    isDefault: a.isDefault,
    isActive: a.isActive,
  });

  return Object.freeze({
    // For the router's ownership check: who owns this address. null when there is no such address or the id is malformed.
    async ownerOf(id) {
      const _id = objectIdOf(id);
      if (!_id) return null;
      const row = await addresses.findOne({ _id, isActive: true }, { projection: { customerUserId: 1 } });
      return row ? { ownerId: String(row.customerUserId) } : null;
    },

    async list({ user }) {
      const rows = await activeOf(user._id);
      const page = { items: rows.map(toAddressResource), nextCursor: null };
      // Default first, then oldest first.
      page.items.sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
      return { status: 200, page };
    },

    async create({ user, body, ip, requestId }) {
      const fields = rules.checkAddressFields(body);
      if (!fields.ok) throw validation([{ path: fields.field, message: fields.reason }]);
      const copies = await geography.resolveServiceableAddress(body);
      if (!copies)
        throw new ApiError(422, 'ADDRESS_NOT_SERVICEABLE', 'Address not available', 'This place is not in an area we serve.', {
          meta: { errors: [{ path: 'pinCodeId', message: 'NOT_SERVICEABLE' }] },
        });
      const userId = user._id;
      return runInTransaction(client, async (session) => {
        const at = clock();
        await lock(userId, at, session);
        const profile = await profiles.findOne({ userId }, { projection: { businessName: 1 }, session });
        if (!profile) throw notFound();
        const actives = await activeOf(userId, session);
        if (actives.length >= rules.MAX_ACTIVE_ADDRESSES)
          throw new ApiError(
            409,
            'ADDRESS_LIMIT',
            'Too many addresses',
            `You can keep at most ${rules.MAX_ACTIVE_ADDRESSES} saved addresses.`,
          );
        const draft = { pinCodeId: body.pinCodeId, addressLine1: fields.value.addressLine1 };
        if (actives.some((a) => rules.sameAddress(a, draft)))
          throw new ApiError(409, 'ADDRESS_EXISTS', 'Address already saved', 'This address is already saved.');
        const doc = {
          customerUserId: userId,
          label: rules.SAVED_ADDRESS_LABEL,
          contactName: fields.value.contactPerson ?? user.fullName,
          contactMobile: fields.value.contactMobile ?? user.mobile ?? null,
          businessName: fields.value.businessName ?? profile.businessName ?? null,
          addressLine1: fields.value.addressLine1,
          addressLine2: fields.value.addressLine2 ?? null,
          landmark: fields.value.landmark ?? null,
          ...Object.fromEntries(ID_KEYS.map((k) => [k, new ObjectId(body[k])])),
          pinCode: copies.pinCode,
          stateName: copies.stateName,
          districtName: copies.districtName,
          talukaName: copies.talukaName,
          villageCityName: copies.villageCityName,
          isDefault: actives.length === 0,
          isActive: true,
          version: 1,
          createdAt: at,
          updatedAt: at,
        };
        const { insertedId } = await addresses.insertOne(doc, { session });
        const saved = { ...doc, _id: insertedId };
        await audit('customer.address.create', user, insertedId, null, snapshot(saved), { ip, requestId }, session);
        return { status: 201, data: toAddressResource(saved), headers: { ETag: etagFor(1) } };
      });
    },

    async update({ user, id, body, ip, requestId }) {
      const _id = objectIdOf(id);
      if (!_id) throw notFound();
      const fields = rules.checkAddressFields(body);
      if (!fields.ok) throw validation([{ path: fields.field, message: fields.reason }]);
      const userId = user._id;
      return runInTransaction(client, async (session) => {
        const at = clock();
        await lock(userId, at, session);
        const current = await addresses.findOne({ _id, customerUserId: userId, isActive: true }, { session });
        if (!current) throw notFound();
        const { isDefault, ...text } = fields.value;
        if (isDefault === false && current.isDefault)
          throw new ApiError(
            422,
            'DEFAULT_REQUIRED',
            'A default address is required',
            'Make another address the default instead of turning this one off.',
            { meta: { errors: [{ path: 'isDefault', message: 'DEFAULT_REQUIRED' }] } },
          );
        const set = {};
        const map = { contactPerson: 'contactName' };
        for (const [k, v] of Object.entries(text)) {
          const column = map[k] ?? k;
          if ((current[column] ?? null) !== v) set[column] = v;
        }
        const makeDefault = isDefault === true && !current.isDefault;
        if (makeDefault) set.isDefault = true;
        if (Object.keys(set).length === 0)
          return { status: 200, data: toAddressResource(current), headers: { ETag: etagFor(current.version) } };
        if (makeDefault)
          await addresses.updateMany(
            { customerUserId: userId, isActive: true, isDefault: true },
            { $set: { isDefault: false, updatedAt: at }, $inc: { version: 1 } },
            { session },
          );
        const updated = await addresses.findOneAndUpdate(
          { _id, customerUserId: userId, isActive: true },
          { $set: { ...set, updatedAt: at }, $inc: { version: 1 } },
          { session, returnDocument: 'after' },
        );
        if (!updated) throw notFound();
        await audit('customer.address.update', user, _id, snapshot(current), snapshot(updated), { ip, requestId }, session);
        return { status: 200, data: toAddressResource(updated), headers: { ETag: etagFor(updated.version) } };
      });
    },

    async deactivate({ user, id, ip, requestId }) {
      const _id = objectIdOf(id);
      if (!_id) throw notFound();
      const userId = user._id;
      return runInTransaction(client, async (session) => {
        const at = clock();
        await lock(userId, at, session);
        const actives = await activeOf(userId, session);
        const plan = rules.planRemoval(actives, _id);
        if (!plan.allowed) {
          if (plan.reason === 'NOT_FOUND') throw notFound();
          throw new ApiError(409, 'LAST_ADDRESS', 'Last address', 'Add another address before removing this one.');
        }
        const before = actives.find((a) => String(a._id) === String(_id));
        await addresses.updateOne(
          { _id },
          { $set: { isActive: false, isDefault: false, updatedAt: at }, $inc: { version: 1 } },
          { session },
        );
        if (plan.promote)
          await addresses.updateOne(
            { _id: new ObjectId(plan.promote) },
            { $set: { isDefault: true, updatedAt: at }, $inc: { version: 1 } },
            { session },
          );
        await audit(
          'customer.address.deactivate',
          user,
          _id,
          snapshot(before),
          { ...snapshot(before), isActive: false, isDefault: false },
          { ip, requestId },
          session,
        );
        return { status: 204 };
      });
    },
  });
}
