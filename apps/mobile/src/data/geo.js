// The five service-area pickers (state, district, taluka, village/city, PIN code). Public lists, no sign-in. Each level is asked for
// with the id of the level above it. An empty list is a real answer (the master may not be loaded yet) and is shown as such.
export const LEVELS = Object.freeze([
  { key: 'stateId', path: '/geo/states', parent: null },
  { key: 'districtId', path: '/geo/districts', parent: 'stateId' },
  { key: 'talukaId', path: '/geo/talukas', parent: 'districtId' },
  { key: 'villageCityId', path: '/geo/villages', parent: 'talukaId' },
  { key: 'pinCodeId', path: '/geo/pincodes', parent: 'villageCityId' },
]);

const MAX_PAGES = 10;

/** A node's name in the chosen language, falling back to the other language, then the code. */
export function geoLabel(node, language) {
  const other = language === 'hi' ? 'en' : 'hi';
  return node?.name?.[language]?.trim() || node?.name?.[other]?.trim() || node?.code || '';
}

/** Every page of one level under `parentId`, as [{ id, label }]. Resolves { ok: true, items } or { ok: false, code }. */
export async function loadLevel(api, level, parentId, language) {
  const items = [];
  let cursor;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const res = await api.get(level.path, {
      query: { ...(level.parent ? { [level.parent]: parentId } : {}), limit: 100, cursor },
    });
    if (!res.ok || !res.page) return { ok: false, code: res.code ?? 'UNKNOWN_ERROR' };
    for (const node of res.page.items) items.push({ id: node.id, label: geoLabel(node, language) });
    cursor = res.page.nextCursor;
    if (!cursor) return { ok: true, items };
  }
  return { ok: true, items }; // more than 1000 places under one parent is not expected; what was read is shown
}

/** The ids chosen below `levelKey` are no longer valid once that level changes. */
export function clearBelow(address, levelKey) {
  const i = LEVELS.findIndex(l => l.key === levelKey);
  const next = { ...address };
  for (const l of LEVELS.slice(i + 1)) next[l.key] = null;
  return next;
}
