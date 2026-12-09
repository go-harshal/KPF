// Marketing PIN assignment rules (Blueprint 5.3.5). Pure functions: no database, no clock of their own.
//
// One assignment document per Marketing user (D-0105 proposal). It lists the PIN-code places that user may work in and the period
// in which the list applies. Access ends when `effectiveTo` passes; there is no separate "revoke" operation in the contract.
const HEX24 = /^[0-9a-f]{24}$/i;
export const MAX_PINS_PER_ASSIGNMENT = 500;

export const STATES = Object.freeze({ SCHEDULED: 'SCHEDULED', ACTIVE: 'ACTIVE', ENDED: 'ENDED' });

const asDate = (v) => {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(v)) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

/**
 * Check a request body. Answers { ok:true, value:{ marketingUserId, pinCodeIds, effectiveFrom, effectiveTo } } or
 * { ok:false, reason } where reason is a fixed code. effectiveFrom defaults to `now`; effectiveTo defaults to null (no end).
 */
export function checkAssignment(body, now) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return { ok: false, reason: 'BODY_NOT_VALID' };
  const { marketingUserId, pinCodeIds } = body;
  if (typeof marketingUserId !== 'string' || !HEX24.test(marketingUserId)) return { ok: false, reason: 'MARKETING_USER_NOT_VALID' };
  if (!Array.isArray(pinCodeIds) || pinCodeIds.length === 0 || pinCodeIds.length > MAX_PINS_PER_ASSIGNMENT)
    return { ok: false, reason: 'PIN_LIST_NOT_VALID' };
  if (!pinCodeIds.every((p) => typeof p === 'string' && HEX24.test(p))) return { ok: false, reason: 'PIN_LIST_NOT_VALID' };
  const ids = pinCodeIds.map((p) => p.toLowerCase());
  if (new Set(ids).size !== ids.length) return { ok: false, reason: 'PIN_LIST_HAS_DUPLICATES' };
  let from = now;
  if (body.effectiveFrom !== undefined) {
    from = asDate(body.effectiveFrom);
    if (!from) return { ok: false, reason: 'EFFECTIVE_FROM_NOT_VALID' };
  }
  let to = null;
  if (body.effectiveTo !== undefined && body.effectiveTo !== null) {
    to = asDate(body.effectiveTo);
    if (!to) return { ok: false, reason: 'EFFECTIVE_TO_NOT_VALID' };
    if (to.getTime() <= from.getTime()) return { ok: false, reason: 'EFFECTIVE_TO_NOT_AFTER_FROM' };
  }
  return { ok: true, value: { marketingUserId: marketingUserId.toLowerCase(), pinCodeIds: ids, effectiveFrom: from, effectiveTo: to } };
}

/** SCHEDULED before it starts, ACTIVE inside the period, ENDED after it. A deactivated flag also reads as ENDED. */
export function stateOf(doc, now) {
  if (doc.active === false) return STATES.ENDED;
  if (doc.effectiveFrom.getTime() > now.getTime()) return STATES.SCHEDULED;
  if (doc.effectiveTo && doc.effectiveTo.getTime() <= now.getTime()) return STATES.ENDED;
  return STATES.ACTIVE;
}

/** The PIN ids that give scope right now: the list while ACTIVE, nothing otherwise. */
export function effectivePins(doc, now) {
  return doc && stateOf(doc, now) === STATES.ACTIVE ? doc.pinCodeIds.map(String) : [];
}
