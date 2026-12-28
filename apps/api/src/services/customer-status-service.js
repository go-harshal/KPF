// Customer account status (D-0207; PRD 7.4, 7.6): suspend, deactivate and reactivate a customer.
//  - Suspended: signed out everywhere and no catalogue, cart or orders; sign-in, grievance and privacy requests stay (the engine's
//    SUSPENDED states already say that). Deactivated: no access at all.
//  - A reason is required and goes only to the audit log; the customer is e-mailed that the status changed, never the reason.
//  - The change is made against the version the person saw (the customer profile's version), in one transaction with the audit event.
//  - Every access token issued before the change stops working (authVersion), and every session is ended.
//  - Open orders are put ON HOLD when a customer is suspended or deactivated (owner ruling 2026-12-21): the order keeps its place in
//    `heldFrom` and a reason, stock is not touched (nothing is reserved). Reactivating the customer does NOT release them: staff
//    resume each held order (the existing resume step goes back to `heldFrom`).
//  - Deactivating a Taluka or PIN code deactivates the customers whose only active addresses are there (PRD 8.3, owner ruling
//    2026-12-21): `deactivateForArea`, called by the geography service inside its own transaction.
import { ObjectId } from 'mongodb';
import { ApiError } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { CUSTOMER_ADDRESSES, CUSTOMER_PROFILES } from '../db/customers.js';
import { runInTransaction } from '../db/transaction.js';
import { updateVersioned } from '../db/version.js';

export const CUSTOMER_STATUS_ACTIONS = Object.freeze({
  suspend: { from: ['ACTIVE'], to: 'SUSPENDED', audit: 'customer.suspend', template: 'account_suspended' },
  deactivate: { from: ['ACTIVE', 'SUSPENDED'], to: 'DEACTIVATED', audit: 'customer.deactivate', template: 'account_deactivated' },
  reactivate: { from: ['SUSPENDED', 'DEACTIVATED'], to: 'ACTIVE', audit: 'customer.reactivate', template: 'account_reactivated' },
});

/** The rule on its own, so it can be tested: null when the change is allowed, otherwise the reason it is not. */
export function statusChangeProblem({ action, status, approval }) {
  const rule = CUSTOMER_STATUS_ACTIONS[action];
  if (!rule) return 'UNKNOWN_ACTION';
  if (!rule.from.includes(status)) return 'STATUS_NOT_ALLOWED';
  if (action === 'reactivate' && approval !== 'APPROVED') return 'NEVER_APPROVED';
  return null;
}

const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const invalid = (path, message) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'A value in the request is not valid.', {
    meta: { errors: [{ path, message }] },
  });

// The orders that a suspension or deactivation puts on hold: everything still moving that is not already on hold or in a stock
// exception (those already wait for staff).
export const HOLDABLE_ORDER_STATUSES = Object.freeze([
  'PENDING_APPROVAL',
  'CONFIRMED',
  'PAYMENT_PENDING',
  'PROCESSING',
  'READY_FOR_PICKUP',
]);
const MAX_AREA_CUSTOMERS = 500;
const CUSTOMER_TYPES = ['TRADER', 'RESTAURANT', 'SHOP_OWNER', 'CUSTOMER'];

export function createCustomerStatusService({ client, db, clock = () => new Date(), outbox, log = () => {}, onboarding }) {
  const users = db.collection('users');
  const profiles = db.collection(CUSTOMER_PROFILES);
  const sessions = db.collection('authSessions');
  const orders = db.collection('orders');
  const addresses = db.collection(CUSTOMER_ADDRESSES);

  // The change itself, inside the caller's transaction: account status, token version, sessions, held orders, audit event.
  async function applyChange({ session, user, profile, rule, reason, actor, ip, requestId, id, areaId = null }) {
    const userId = user._id;
    const at = clock();
    const set = { accountStatus: rule.to, updatedAt: at };
    if (rule.to === 'DEACTIVATED') Object.assign(set, { deactivatedAt: at, deactivationReason: reason, deactivatedByAreaId: areaId });
    if (rule.to === 'ACTIVE') Object.assign(set, { deactivatedAt: null, deactivationReason: null, deactivatedByAreaId: null });
    const moved = await users.updateOne(
      { _id: userId, accountStatus: user.accountStatus },
      { $set: set, $inc: { authVersion: 1 } },
      { session },
    );
    if (moved.matchedCount !== 1)
      throw new ApiError(409, 'STATUS_NOT_ALLOWED', 'Not allowed', 'The account changed state during this change.');
    const updated = await updateVersioned(profiles, { userId }, profile.version, { $set: {} }, { session, now: clock });
    const leaving = rule.to !== 'ACTIVE';
    const ended = leaving
      ? (
          await sessions.updateMany(
            { userId, revokedAt: null },
            { $set: { revokedAt: at, revokedReason: `CUSTOMER_${rule.to}` } },
            { session },
          )
        ).modifiedCount
      : 0;
    const held = leaving ? await holdOpenOrders({ session, userId, rule, reason, actor, at }) : [];
    await appendAuditEvent(
      db,
      {
        actorUserId: String(actor.id),
        actorRole: actor.role,
        actorName: actor.fullName,
        action: rule.audit,
        module: 'customers',
        targetType: 'customer',
        targetId: id,
        before: { accountStatus: user.accountStatus, version: profile.version },
        after: {
          accountStatus: rule.to,
          version: updated.version,
          sessionsEnded: ended,
          ordersHeld: held.length,
          ...(held.length ? { heldOrderIds: held.slice(0, 50) } : {}),
        },
        ip: ip ?? null,
        requestId,
        reason,
      },
      { session, clock },
    );
  }

  // Each open order goes to ON_HOLD one by one (one version check each), remembering where it was in `heldFrom`.
  async function holdOpenOrders({ session, userId, rule, reason, actor, at }) {
    const open = await orders
      .find(
        { customerUserId: userId, status: { $in: [...HOLDABLE_ORDER_STATUSES] } },
        { session, projection: { _id: 1, status: 1, version: 1 } },
      )
      .toArray();
    const note = `Customer account ${rule.to === 'SUSPENDED' ? 'suspended' : 'deactivated'}: ${reason}`.slice(0, 500);
    const held = [];
    for (const o of open) {
      const done = await orders.updateOne(
        { _id: o._id, version: o.version, status: o.status },
        {
          $set: { status: 'ON_HOLD', heldFrom: o.status, statusReason: note, pendingPrice: null, updatedAt: at },
          $inc: { version: 1 },
          $push: {
            statusHistory: {
              $each: [{ status: 'ON_HOLD', at, by: { id: String(actor.id), role: actor.role, fullName: actor.fullName }, note }],
              $slice: -60,
            },
          },
        },
        { session },
      );
      if (done.matchedCount === 1) held.push(String(o._id));
    }
    return held;
  }

  // Allowed types and pricing class of an approved customer (PRD 7.5, 10.1; D-0245). Orders already placed are not touched.
  async function setClassification({ id, body, actor, ip, requestId }) {
    if (typeof id !== 'string' || !ObjectId.isValid(id)) throw notFound();
    const userId = new ObjectId(id);
    const types = CUSTOMER_TYPES.filter((t) => body.approvedCustomerTypes.includes(t));
    const classId = body.pricingClassId === null ? null : new ObjectId(body.pricingClassId);
    await runInTransaction(client, async (session) => {
      const profile = await profiles.findOne({ userId }, { session });
      const user = await users.findOne({ _id: userId, principalType: 'CUSTOMER' }, { session });
      if (!profile || !user || profile.approval?.status === 'DRAFT' || profile.closedAt) throw notFound();
      if (profile.approval?.status !== 'APPROVED')
        throw new ApiError(409, 'CUSTOMER_NOT_APPROVED', 'Not allowed', 'Only an approved customer can be changed this way.');
      if (profile.version !== body.expectedVersion)
        throw new ApiError(412, 'VERSION_MISMATCH', 'Version mismatch', 'The record changed since you loaded it. Reload and try again.');
      const was = { approvedCustomerTypes: [...profile.customerTypes], pricingClassId: String(profile.pricingClassId ?? '') || null };
      const next = { approvedCustomerTypes: types, pricingClassId: classId ? String(classId) : null };
      if (was.pricingClassId === next.pricingClassId && was.approvedCustomerTypes.join() === types.join()) return;
      if (classId && was.pricingClassId !== next.pricingClassId) {
        const cls = await db.collection('pricingClasses').findOne({ _id: classId }, { session, projection: { status: 1 } });
        if (cls?.status !== 'ACTIVE') throw invalid('pricingClassId', 'PRICING_CLASS_NOT_FOUND_OR_INACTIVE');
      }
      const updated = await updateVersioned(
        profiles,
        { userId },
        profile.version,
        { $set: { customerTypes: types, pricingClassId: classId } },
        { session, now: clock },
      );
      await appendAuditEvent(
        db,
        {
          actorUserId: String(actor.id),
          actorRole: actor.role,
          actorName: actor.fullName,
          action: 'customer.classification.update',
          module: 'customers',
          targetType: 'customer',
          targetId: id,
          before: { ...was, version: profile.version },
          after: { ...next, version: updated.version },
          ip: ip ?? null,
          requestId,
          reason: body.reason,
        },
        { session, clock },
      );
    });
    const data = await onboarding.customerAfterEdit(userId);
    return { status: 200, data, version: data.version };
  }

  /**
   * PRD 8.3: a Taluka or PIN code was just deactivated. Customers whose ONLY active addresses are in that area are deactivated (their
   * open orders can not exist: the area guard refuses the deactivation while orders are pending). A customer with an active address
   * elsewhere keeps the account and is counted in `keptWithOtherAddress`; Marketing assignments to the area's PIN codes are switched
   * off. Runs inside the geography service's transaction. Returns the e-mails to queue after the commit.
   */
  // Read only: who a Taluka or PIN code deactivation would switch off, and who it would keep. The same split as deactivateForArea.
  async function previewForArea({ level, nodeId }) {
    const key = level === 'PIN_CODE' ? 'pinCodeId' : 'talukaId';
    const node = new ObjectId(nodeId);
    const here = await addresses.distinct('customerUserId', { [key]: node, isActive: true });
    const tooMany = here.length > MAX_AREA_CUSTOMERS;
    const counted = tooMany ? here.slice(0, MAX_AREA_CUSTOMERS) : here;
    const other = await addresses
      .aggregate([
        { $match: { customerUserId: { $in: counted }, isActive: true, [key]: { $ne: node } } },
        { $group: { _id: '$customerUserId', n: { $sum: 1 } } },
      ])
      .toArray();
    const otherCount = new Map(other.map((r) => [String(r._id), r.n]));
    const alone = counted.filter((id) => !otherCount.has(String(id)));
    const rows = alone.length
      ? await users.find({ _id: { $in: alone }, principalType: 'CUSTOMER' }, { projection: { accountStatus: 1 } }).toArray()
      : [];
    const live = rows.filter((u) => u.accountStatus === 'ACTIVE' || u.accountStatus === 'SUSPENDED').length;
    const keptIds = counted.filter((id) => otherCount.has(String(id))).slice(0, 50);
    const names = keptIds.length
      ? await profiles.find({ userId: { $in: keptIds } }, { projection: { userId: 1, fullName: 1 } }).toArray()
      : [];
    const nameOf = new Map(names.map((p) => [String(p.userId), p.fullName]));
    return {
      toDeactivate: live,
      keptWithOtherAddress: counted.length - alone.length,
      notActive: alone.length - live,
      tooMany,
      keptCustomers: keptIds.map((id) => ({
        id: String(id),
        fullName: nameOf.get(String(id)) ?? '',
        otherAddresses: otherCount.get(String(id)),
      })),
    };
  }

  async function deactivateForArea({ level, nodeId, pinIds, alsoDeactivate = [], actor, ip, requestId, session }) {
    const key = level === 'PIN_CODE' ? 'pinCodeId' : 'talukaId';
    const here = await addresses.distinct('customerUserId', { [key]: new ObjectId(nodeId), isActive: true }, { session });
    if (here.length > MAX_AREA_CUSTOMERS)
      throw new ApiError(
        409,
        'GEO_CASCADE_TOO_LARGE',
        'Too many customers',
        `More than ${MAX_AREA_CUSTOMERS} customers live here. Ask the development team to run the change in parts.`,
      );
    const elsewhere = new Set(
      (
        await addresses.distinct(
          'customerUserId',
          { customerUserId: { $in: here }, isActive: true, [key]: { $ne: new ObjectId(nodeId) } },
          { session },
        )
      ).map(String),
    );
    // D-0213: the Super Admin may choose some of the kept customers to deactivate too; each must be one of them.
    const chosen = new Set(alsoDeactivate.map(String));
    const hereSet = new Set(here.map(String));
    for (const id of chosen)
      if (!hereSet.has(id) || !elsewhere.has(id)) throw invalid('alsoDeactivateCustomerIds', 'ALSO_DEACTIVATE_NOT_ALLOWED');
    const emails = [];
    let deactivated = 0;
    let byChoice = 0;
    let kept = 0;
    let skipped = 0;
    const why = `Area deactivated (${level === 'PIN_CODE' ? 'PIN code' : 'Taluka'} ${nodeId})`;
    const whyChosen = `${why}, chosen by the Super Admin`;
    for (const userId of here) {
      const picked = chosen.has(String(userId));
      if (elsewhere.has(String(userId)) && !picked) {
        kept += 1;
        continue;
      }
      const user = await users.findOne({ _id: userId, principalType: 'CUSTOMER' }, { session });
      const profile = user ? await profiles.findOne({ userId }, { session }) : null;
      const rule = CUSTOMER_STATUS_ACTIONS.deactivate;
      if (
        !user ||
        !profile ||
        statusChangeProblem({ action: 'deactivate', status: user.accountStatus, approval: profile.approval?.status })
      ) {
        skipped += 1; // not Active or Suspended (waiting, rejected, already deactivated): nothing to switch off
        continue;
      }
      await applyChange({
        session,
        user,
        profile,
        rule,
        reason: picked ? whyChosen : why,
        actor,
        ip,
        requestId,
        id: String(userId),
        areaId: new ObjectId(nodeId),
      });
      emails.push({ to: user.email, template: rule.template, locale: user.language === 'hi' ? 'hi' : 'en' });
      deactivated += 1;
      if (picked) byChoice += 1;
    }
    const pins = level === 'PIN_CODE' ? [new ObjectId(nodeId)] : pinIds.map((x) => new ObjectId(x));
    let assignmentsChanged = 0;
    if (pins.length > 0) {
      const rows = await db
        .collection('marketingPinAssignments')
        .find({ pinCodeIds: { $in: pins } }, { session })
        .toArray();
      const gone = new Set(pins.map(String));
      for (const a of rows) {
        const left = a.pinCodeIds.filter((x) => !gone.has(String(x)));
        // the list may not be empty (the collection says so), so the last PIN code switches the assignment off instead
        const set = left.length > 0 ? { pinCodeIds: left } : { active: false };
        await db
          .collection('marketingPinAssignments')
          .updateOne({ _id: a._id, version: a.version }, { $set: { ...set, updatedAt: clock() }, $inc: { version: 1 } }, { session });
        assignmentsChanged += 1;
      }
    }
    return { emails, deactivated, deactivatedByChoice: byChoice, keptWithOtherAddress: kept, skipped, assignmentsChanged };
  }

  const MAX_REACTIVATE = 500;

  // D-0214: the customers that this Taluka or PIN code's deactivation switched off and that can come back (never approved ones cannot).
  async function reactivationPreviewForArea({ nodeId }) {
    const rows = await users
      .find(
        { principalType: 'CUSTOMER', accountStatus: 'DEACTIVATED', deactivatedByAreaId: new ObjectId(nodeId) },
        { projection: { _id: 1 } },
      )
      .limit(MAX_REACTIVATE + 1)
      .toArray();
    const tooMany = rows.length > MAX_REACTIVATE;
    const ids = rows.slice(0, MAX_REACTIVATE).map((r) => r._id);
    const profs = ids.length
      ? await profiles.find({ userId: { $in: ids } }, { projection: { userId: 1, fullName: 1, approval: 1 } }).toArray()
      : [];
    const customers = profs
      .filter((p) => p.approval?.status === 'APPROVED')
      .map((p) => ({ id: String(p.userId), fullName: p.fullName ?? '' }))
      .sort((a, b) => a.fullName.localeCompare(b.fullName) || a.id.localeCompare(b.id));
    return { customers, notReactivatable: ids.length - customers.length, tooMany };
  }

  // Reactivates the listed customers, all or none. Each must have been deactivated by this very place and must have been approved.
  // With `session` the changes join the caller's transaction (the place switch-on, D-0218): nothing is queued here and the e-mails come
  // back in `emails` for the caller to queue after its own commit. Without one, this runs its own transaction and queues them.
  async function reactivateForArea({ nodeId, customerIds, reason, actor, ip, requestId, session: joined = null }) {
    if (!Array.isArray(customerIds) || customerIds.length < 1 || customerIds.length > MAX_REACTIVATE)
      throw invalid('customerIds', 'CUSTOMER_IDS_NOT_VALID');
    const text = typeof reason === 'string' ? reason.trim() : '';
    if (text.length < 3 || text.length > 500) throw invalid('reason', 'LENGTH_3_TO_500');
    const ids = [];
    for (const raw of customerIds) {
      if (typeof raw !== 'string' || !/^[0-9a-f]{24}$/i.test(raw) || ids.includes(raw))
        throw invalid('customerIds', 'CUSTOMER_IDS_NOT_VALID');
      ids.push(raw);
    }
    const node = new ObjectId(nodeId);
    const work = async (session) => {
      const out = [];
      for (const raw of ids) {
        const userId = new ObjectId(raw);
        const user = await users.findOne({ _id: userId, principalType: 'CUSTOMER' }, { session });
        const profile = user ? await profiles.findOne({ userId }, { session }) : null;
        if (
          !user ||
          !profile ||
          user.accountStatus !== 'DEACTIVATED' ||
          String(user.deactivatedByAreaId ?? '') !== String(node) ||
          statusChangeProblem({ action: 'reactivate', status: user.accountStatus, approval: profile.approval?.status })
        )
          throw invalid('customerIds', 'REACTIVATE_NOT_ALLOWED');
        await applyChange({
          session,
          user,
          profile,
          rule: CUSTOMER_STATUS_ACTIONS.reactivate,
          reason: `${text} (place ${nodeId} switched back on)`,
          actor,
          ip,
          requestId,
          id: raw,
        });
        out.push({ to: user.email, template: CUSTOMER_STATUS_ACTIONS.reactivate.template, locale: user.language === 'hi' ? 'hi' : 'en' });
      }
      return out;
    };
    if (joined) {
      const emails = await work(joined);
      return { reactivated: emails.length, emails };
    }
    const mails = await runInTransaction(client, work);
    for (const m of mails) {
      try {
        await outbox?.enqueue(m);
      } catch {
        log('error', { message: 'could not queue the customer status e-mail' });
      }
    }
    return { reactivated: mails.length };
  }

  async function change({ action, id, body, actor, ip, requestId }) {
    const rule = CUSTOMER_STATUS_ACTIONS[action];
    if (!rule) throw new TypeError(`not a customer status action: ${String(action)}`);
    const userId = typeof id === 'string' && ObjectId.isValid(id) && String(new ObjectId(id)) === id ? new ObjectId(id) : null;
    if (!userId) throw notFound();
    const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
    if (reason.length < 3 || reason.length > 500) throw invalid('reason', 'LENGTH_3_TO_500');
    if (!Number.isInteger(body?.expectedVersion) || body.expectedVersion < 1) throw invalid('expectedVersion', 'VERSION_NOT_VALID');

    const target = await runInTransaction(client, async (session) => {
      const profile = await profiles.findOne({ userId }, { session });
      const user = profile ? await users.findOne({ _id: userId, principalType: 'CUSTOMER' }, { session }) : null;
      if (!profile || !user || profile.approval?.status === 'DRAFT' || profile.closedAt) throw notFound();
      if (body.expectedVersion !== profile.version)
        throw new ApiError(412, 'VERSION_MISMATCH', 'Version mismatch', 'The customer changed since you loaded it. Reload and try again.');
      const problem = statusChangeProblem({ action, status: user.accountStatus, approval: profile.approval?.status });
      if (problem)
        throw new ApiError(
          409,
          problem,
          'Not allowed',
          problem === 'NEVER_APPROVED'
            ? 'This customer was never approved, so the account cannot be made active this way.'
            : 'The customer is not in a state this change applies to.',
        );
      await applyChange({ session, user, profile, rule, reason, actor, ip, requestId, id });
      return { email: user.email, language: user.language };
    });

    // After the commit, best effort: the e-mail says the status changed, never why.
    try {
      await outbox?.enqueue({ to: target.email, template: rule.template, locale: target.language === 'hi' ? 'hi' : 'en' });
    } catch {
      log('error', { message: 'could not queue the customer status e-mail' });
    }
    const data = await onboarding.customerAfterEdit(userId);
    return { status: 200, data, version: data.version };
  }

  return Object.freeze({
    deactivateForArea,
    previewForArea,
    setClassification,
    reactivationPreviewForArea,
    reactivateForArea,
    suspend: (args) => change({ ...args, action: 'suspend' }),
    deactivate: (args) => change({ ...args, action: 'deactivate' }),
    reactivate: (args) => change({ ...args, action: 'reactivate' }),
  });
}
