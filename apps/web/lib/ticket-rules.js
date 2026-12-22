// Which ticket buttons a role may show (screen A21). The server decides in the end. This only avoids offering a button that will be
// refused. The level ceiling is read from the policy table (`ticketLevelAtMost:N`), not copied, and a test compares it with the
// real authorisation engine for every role and level.
import { POLICY } from '@kpf/shared/authz-policy';

/** Role rank for tickets: L1 Assistant Manager, L2 General Manager, L3 Super Admin (PRD 18.2; contract text of assign). */
export const TICKET_ROLE_RANK = Object.freeze({ ASSISTANT_MANAGER: 1, GENERAL_MANAGER: 2, SUPER_ADMIN: 3 });

/** True when the role may reply to, resolve, reopen or escalate a ticket that is at this level. Anything unknown is refused. */
export function canActOnTicket(role, level) {
  return (POLICY.tickets?.[role] ?? []).some(
    (grant) =>
      grant.levels.includes('write') &&
      (grant.when ?? []).every((cond) => {
        const m = /^ticketLevelAtMost:(\d)$/.exec(cond);
        return m !== null && Number.isInteger(level) && level >= 1 && level <= Number(m[1]);
      }),
  );
}

/** True when the role may assign tickets (Super Admin and General Manager). */
export const canAssignTickets = (role) => (POLICY.tickets?.[role] ?? []).some((grant) => grant.levels.includes('decide'));

/** The management roles that may be given a ticket at this level: the role must rank at least as high as the ticket's level. */
export const assigneeRolesFor = (level) => Object.keys(TICKET_ROLE_RANK).filter((r) => TICKET_ROLE_RANK[r] >= level);

/** The levels a ticket may be escalated to from this one: higher levels only, and only L2 and L3 exist as targets. */
export const escalationTargets = (level) => [2, 3].filter((l) => l > level);

export const TARGET_PRIORITIES = Object.freeze(['URGENT', 'HIGH', 'NORMAL', 'LOW']);

/** Hours typed per priority; blank means no target. { ok, value } or { ok: false }. `read(name)` returns the field's text. */
export function checkTargetsForm(read) {
  const targets = {};
  for (const priority of TARGET_PRIORITIES) {
    const row = {};
    for (const field of ['respondHours', 'resolveHours']) {
      const text = String(read(`${priority}_${field}`) ?? '').trim();
      if (text !== '' && !(/^[0-9]{1,3}$/.test(text) && Number(text) >= 1 && Number(text) <= 720)) return { ok: false };
      row[field] = text === '' ? null : Number(text);
    }
    targets[priority] = row;
  }
  return { ok: true, value: { targets } };
}
