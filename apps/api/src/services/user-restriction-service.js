// Restrictions on one staff member (PRD 6.3 "permission assignments", 6.6; D-0268): GET and PUT /admin/users/{id}/permissions.
//
//  - Only takes access away: per area 'VIEW_ONLY' or 'NONE', and only for areas the person's role already has. It never adds access.
//  - Super Admin restricts anyone below; a General Manager only users below General Manager (the router applies that), never
//    themselves, never an area they are restricted in, and never a restriction the Super Admin placed.
//  - The Super Admin cannot be restricted. A change applies to the person's very next request.
//  - Restrictions survive a role change: keeping one can only mean less access.
import { ObjectId } from 'mongodb';
import { ApiError, authz } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { runInTransaction } from '../db/transaction.js';
import { USER_RESTRICTIONS } from '../db/user-restrictions.js';

const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const validation = (path, message) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', {
    meta: { errors: [{ path, message }] },
  });
const stale = () =>
  new ApiError(412, 'VERSION_MISMATCH', 'Version mismatch', 'The record changed since you loaded it. Reload and try again.');
const refused = (code, detail) => new ApiError(403, code, 'Not permitted', detail);
const oidOf = (v) => (typeof v === 'string' && ObjectId.isValid(v) && String(new ObjectId(v)) === v ? new ObjectId(v) : null);

export function createUserRestrictionService({ client, db, clock = () => new Date() }) {
  const users = db.collection('users');
  const rows = db.collection(USER_RESTRICTIONS);

  const find = async (id, session) => {
    const _id = oidOf(id);
    const user = _id ? await users.findOne({ _id, principalType: 'MANAGEMENT', accountStatus: { $ne: 'DELETED' } }, { session }) : null;
    if (!user) throw notFound();
    return user;
  };
  const stored = (userId, session) => rows.findOne({ _id: userId }, { session });

  async function resource(user, row, actor) {
    const allowed = authz.restrictableAreas(user.managementRole);
    const names = new Set(allowed.map((a) => a.area));
    const own = actor.role === 'GENERAL_MANAGER' ? ((await stored(actor.id))?.restrictions ?? []) : [];
    const current = (row?.restrictions ?? []).filter((r) => names.has(r.area));
    const locked = (area) =>
      actor.role === 'GENERAL_MANAGER' &&
      (own.some((r) => r.area === area) || current.some((r) => r.area === area && r.setByRole === 'SUPER_ADMIN'));
    return {
      userId: String(user._id),
      role: user.managementRole,
      version: row?.version ?? 0,
      restrictions: current.map((r) => ({ area: r.area, access: r.access, setByRole: r.setByRole })),
      areas: allowed.map((a) => ({ area: a.area, changes: a.changes, locked: locked(a.area) })),
    };
  }

  return Object.freeze({
    async get({ id, actor }) {
      const user = await find(id);
      return { status: 200, data: await resource(user, await stored(user._id), actor) };
    },

    async replace({ id, body, actor, ip, requestId }) {
      return runInTransaction(client, async (session) => {
        const user = await find(id, session);
        if (String(user._id) === String(actor.id))
          throw new ApiError(409, 'SELF_ACTION_REFUSED', 'Not allowed', 'You cannot change your own permissions.');
        if (user.managementRole === 'SUPER_ADMIN') throw refused('SUPER_ADMIN_UNRESTRICTABLE', 'The Super Admin cannot be restricted.');
        const row = await stored(user._id, session);
        if (body.expectedVersion !== (row?.version ?? 0)) throw stale();

        const allowed = authz.restrictableAreas(user.managementRole);
        const wanted = new Map();
        body.restrictions.forEach((r, i) => {
          const area = allowed.find((a) => a.area === r.area);
          if (!area) throw validation(`restrictions.${i}.area`, 'AREA_NOT_RESTRICTABLE');
          if (wanted.has(r.area)) throw validation(`restrictions.${i}.area`, 'AREA_REPEATED');
          if (r.access === 'VIEW_ONLY' && !area.changes) throw validation(`restrictions.${i}.access`, 'AREA_IS_VIEW_ONLY_ALREADY');
          wanted.set(r.area, r.access);
        });

        const current = row?.restrictions ?? [];
        const own = actor.role === 'GENERAL_MANAGER' ? ((await stored(actor.id, session))?.restrictions ?? []) : [];
        const at = clock();
        // Entries for areas outside the person's present role are not shown and not touched.
        const next = current.filter((r) => !allowed.some((a) => a.area === r.area));
        const before = {};
        const after = {};
        for (const { area } of allowed) {
          const old = current.find((r) => r.area === area);
          const access = wanted.get(area);
          if ((old?.access ?? null) === (access ?? null)) {
            if (old) next.push(old);
            continue;
          }
          if (actor.role === 'GENERAL_MANAGER') {
            if (old?.setByRole === 'SUPER_ADMIN')
              throw refused('SET_BY_SUPER_ADMIN', 'The Super Admin set this restriction, so only the Super Admin can change it.');
            if (own.some((r) => r.area === area))
              throw refused('AREA_RESTRICTED_FOR_YOU', 'You are restricted in this area yourself, so you cannot change it for others.');
          }
          before[area] = old?.access ?? 'ROLE';
          after[area] = access ?? 'ROLE';
          if (access) next.push({ area, access, setById: String(actor.id), setByRole: actor.role, setAt: at });
        }
        if (Object.keys(after).length === 0) return { status: 200, data: await resource(user, row, actor) };

        const saved = { restrictions: next, version: (row?.version ?? 0) + 1, updatedAt: at, updatedById: String(actor.id) };
        if (row) {
          const done = await rows.updateOne({ _id: user._id, version: row.version }, { $set: saved }, { session });
          if (done.matchedCount !== 1) throw stale();
        } else {
          await rows.insertOne({ _id: user._id, ...saved }, { session });
        }
        await appendAuditEvent(
          db,
          {
            actorUserId: String(actor.id),
            actorRole: actor.role,
            actorName: actor.fullName,
            action: 'user.permissions_changed',
            module: 'users',
            targetType: 'user',
            targetId: String(user._id),
            reason: body.reason,
            before,
            after,
            requestId,
            ip,
          },
          { session, clock },
        );
        return { status: 200, data: await resource(user, { ...saved }, actor) };
      });
    },
  });
}
