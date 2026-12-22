// Restrictions on one staff member (PRD 6.3 "permission assignments"; D-0268). A restriction can only take access away from
// what the role already gives: per area, either 'VIEW_ONLY' (no changes, approvals or exports) or 'NONE' (not even viewing).
// Pure data and functions; the web portal uses them for its menu, the API turns them into the engine's per-user denies.
import { LEVELS } from './constants.js';
import { POLICY } from './policy.js';

export const RESTRICTION_ACCESS = Object.freeze(['VIEW_ONLY', 'NONE']);

const levelsOf = (area, role) => (Object.hasOwn(POLICY, area) ? (POLICY[area][role] ?? []).flatMap((g) => g.levels) : []);

/** The areas that can be restricted for a role. `changes` is true where the role can do more than view, so VIEW_ONLY means something. */
export function restrictableAreas(role) {
  if (role === 'SUPER_ADMIN') return [];
  return Object.keys(POLICY)
    .map((area) => ({ area, levels: levelsOf(area, role) }))
    .filter((a) => a.levels.length > 0)
    .map((a) => ({ area: a.area, changes: a.levels.some((l) => l !== 'read') }));
}

/** The engine's `denies` for a list of { area, access }. */
export const deniesFor = (restrictions) =>
  (restrictions ?? []).flatMap(({ area, access }) =>
    LEVELS.filter((level) => access === 'NONE' || level !== 'read').map((level) => ({ fn: area, level })),
  );

/** True when the person's restrictions leave this level of the area open (it says nothing about what the role grants). */
export function allowsAfterRestrictions(restrictions, area, level = 'read') {
  const r = (restrictions ?? []).find((x) => x.area === area);
  return !r || (r.access === 'VIEW_ONLY' && level === 'read');
}
