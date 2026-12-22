// Choosing which KPI cards the dashboard shows, and in what order (D-0182). The server decides which cards a role may pick and checks
// every save; these helpers only keep the list tidy while the person edits it.

export const MAX_CARDS = 40; // the same limit the server enforces

/** The cards now shown, in order. Without saved choices the dashboard shows every permitted card, so this is also "all selected". */
export const currentIds = (widgets) => (Array.isArray(widgets) ? widgets.map((w) => w.id) : []);

/** Moves the card at `index` one place up (-1) or down (+1). Returns a new list; an edge move changes nothing. */
export function move(ids, index, step) {
  const to = index + step;
  if (index < 0 || index >= ids.length || to < 0 || to >= ids.length) return ids;
  const next = [...ids];
  [next[index], next[to]] = [next[to], next[index]];
  return next;
}

export const remove = (ids, id) => ids.filter((x) => x !== id);

/** Adds a card at the end. Does nothing for a repeat, an unknown card, or a full list. */
export const add = (ids, id, catalogue) =>
  ids.includes(id) || !catalogue.some((k) => k.id === id) || ids.length >= MAX_CARDS ? ids : [...ids, id];

export const sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/** The request body: the chosen cards, and their order as positions. */
export const preferencesBody = (ids) => ({ selectedKpiIds: ids, layout: ids.map((kpiId, position) => ({ kpiId, position })) });

/** The text key for a failed save. */
export function kpiFailure(status) {
  if (status === 0) return 'network';
  if (status === 412 || status === 428) return 'changed';
  if (status === 403) return 'denied';
  if (status === 401) return 'signedOut';
  if (status === 422) return 'invalid';
  return 'failed';
}

/** The roles whose dashboard figures the Super Admin can switch off (PRD 16.1). */
export const LIMITED_ROLES = ['GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING'];

/**
 * The setting to save: for each role, the figures of that role whose box is not ticked. `shown(role, id)` says whether it is ticked.
 * Only what is switched off is kept, so a figure added later shows without anybody having to tick it.
 */
export function hiddenFrom(catalogue, shown) {
  const hidden = {};
  for (const role of LIMITED_ROLES) {
    const ids = catalogue.filter((k) => k.roles.includes(role) && !shown(role, k.id)).map((k) => k.id);
    if (ids.length > 0) hidden[role] = ids;
  }
  return { hidden };
}
