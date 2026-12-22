// Counting the hours of support targets and escalation (PRD 18.3; D-0278). India has one time zone and no daylight saving, so a
// fixed offset of +05:30 is used.
const IST = 330 * 60_000;
const DAY = 86_400_000;
const HOUR = 3_600_000;

export const WEEK_DAYS = Object.freeze(['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']);

const minutesOf = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

/**
 * The moment `hours` hours after `start`. Without a calendar every hour counts. With `calendar` ({days, from, to}, India time) only
 * hours inside it count, and dates in `closed` (YYYY-MM-DD) are skipped. null when ten years of the calendar do not hold that many
 * hours, so nothing ever becomes due.
 */
export function addHours(start, hours, calendar = null, closed = []) {
  const begun = new Date(start).getTime();
  if (!calendar) return new Date(begun + hours * HOUR);
  const opens = minutesOf(calendar.from) * 60_000;
  const shuts = minutesOf(calendar.to) * 60_000;
  const days = new Set(calendar.days);
  const off = new Set(closed);
  const wall = begun + IST; // India wall-clock time, read with the UTC getters
  let left = hours * HOUR;
  for (let i = 0, day = Math.floor(wall / DAY) * DAY; i < 3660; i += 1, day += DAY) {
    const date = new Date(day);
    if (!days.has(WEEK_DAYS[date.getUTCDay()]) || off.has(date.toISOString().slice(0, 10))) continue;
    const from = Math.max(wall, day + opens);
    const room = day + shuts - from;
    if (room <= 0) continue;
    if (left <= room) return new Date(from + left - IST);
    left -= room;
  }
  return null;
}
