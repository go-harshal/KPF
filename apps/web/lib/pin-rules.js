// What the PIN assignment screen (A07) sends. Pure functions.
const END_OF_DAY_IST = 'T23:59:59+05:30';

/**
 * The body for a save. `until` is a date (YYYY-MM-DD) in Indian time, or empty for no end. Access lasts through that whole day.
 * A new assignment with no end leaves effectiveTo out; a change says null, which removes a stored end date.
 */
export function assignmentBody({ userId, pinIds, until, existing, now = new Date() }) {
  const body = { marketingUserId: userId, pinCodeIds: [...pinIds] };
  if (until) body.effectiveTo = new Date(`${until}${END_OF_DAY_IST}`).toISOString();
  else if (existing) body.effectiveTo = null;
  // Giving access back to someone whose assignment has ended starts it again from now.
  if (existing?.status === 'ENDED') body.effectiveFrom = now.toISOString();
  return body;
}

/** Stopping access: the same codes, ending now. */
export const endBody = (existing, now = new Date()) => ({
  marketingUserId: existing.marketingUserId,
  pinCodeIds: [...existing.pinCodeIds],
  ...(new Date(existing.effectiveFrom) >= now ? { effectiveFrom: new Date(now.getTime() - 1000).toISOString() } : {}),
  effectiveTo: now.toISOString(),
});

/** The stored end date as YYYY-MM-DD in Indian time, for the date box; empty when there is none or it has passed. */
export function untilOf(existing, now = new Date()) {
  if (!existing?.effectiveTo || new Date(existing.effectiveTo) <= now) return '';
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(existing.effectiveTo));
}
