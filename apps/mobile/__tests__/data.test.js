import { clearBelow, geoLabel, LEVELS, loadLevel } from '../src/data/geo.js';
import { documentText, loadDocument } from '../src/data/cms.js';

const page = (items, nextCursor) => ({ ok: true, status: 200, data: null, page: { items, nextCursor } });
const node = (id, en, hi) => ({ id, code: `C${id}`, name: { en, hi } });

test('a place is named in the chosen language, then the other one, then its code', () => {
  expect(geoLabel(node('1', 'Dewas', 'देवास'), 'hi')).toBe('देवास');
  expect(geoLabel(node('1', 'Dewas', 'देवास'), 'en')).toBe('Dewas');
  expect(geoLabel(node('1', 'Dewas', ' '), 'hi')).toBe('Dewas');
  expect(geoLabel({ id: '2', code: 'X9', name: { en: '', hi: '' } }, 'en')).toBe('X9');
});

test('every page is read, the parent id goes in the right query field, and the labels come out', async () => {
  const get = jest
    .fn()
    .mockResolvedValueOnce(page([node('a', 'A', 'अ')], 'next'))
    .mockResolvedValueOnce(page([node('b', 'B', 'ब')], null));
  const out = await loadLevel({ get }, LEVELS[1], 'state-1', 'en');
  expect(out).toEqual({ ok: true, items: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] });
  expect(get).toHaveBeenNthCalledWith(1, '/geo/districts', { query: { stateId: 'state-1', limit: 100, cursor: undefined } });
  expect(get).toHaveBeenNthCalledWith(2, '/geo/districts', { query: { stateId: 'state-1', limit: 100, cursor: 'next' } });
});

test('states are asked for without a parent; an empty list is a real answer; a failure keeps its code', async () => {
  const get = jest.fn().mockResolvedValueOnce(page([], null));
  expect(await loadLevel({ get }, LEVELS[0], null, 'en')).toEqual({ ok: true, items: [] });
  expect(get.mock.calls[0][1].query).toEqual({ limit: 100, cursor: undefined });
  const bad = jest.fn().mockResolvedValue({ ok: false, status: 0, code: 'NETWORK', page: null });
  expect(await loadLevel({ get: bad }, LEVELS[0], null, 'en')).toEqual({ ok: false, code: 'NETWORK' });
});

test('changing a level clears every level below it and nothing above', () => {
  const a = { stateId: 's', districtId: 'd', talukaId: 't', villageCityId: 'v', pinCodeId: 'p', addressLine1: 'x' };
  expect(clearBelow(a, 'districtId')).toEqual({ ...a, talukaId: null, villageCityId: null, pinCodeId: null });
  expect(clearBelow(a, 'pinCodeId')).toEqual(a);
  expect(clearBelow(a, 'stateId').districtId).toBeNull();
});

test('a published document gives its version (as text) and content; unpublished is "missing"; other failures are "failed"', async () => {
  const get = jest.fn().mockResolvedValueOnce({ ok: true, status: 200, data: { key: 'terms', version: 3, content: { en: 'E', hi: 'H' } } });
  expect(await loadDocument({ get }, 'terms')).toEqual({ status: 'ok', version: '3', content: { en: 'E', hi: 'H' } });
  expect(get).toHaveBeenCalledWith('/cms/terms');
  expect(await loadDocument({ get: async () => ({ ok: false, status: 404, code: 'NOT_FOUND' }) }, 'terms')).toEqual({ status: 'missing' });
  expect(await loadDocument({ get: async () => ({ ok: false, status: 0, code: 'NETWORK' }) }, 'terms')).toEqual({ status: 'failed', code: 'NETWORK' });
  expect(await loadDocument({ get: async () => ({ ok: true, status: 200, data: { content: { en: 'E', hi: 'H' } } }) }, 'terms')).toMatchObject({ status: 'failed' });
});

test('document text follows the chosen language and falls back to the other one', () => {
  expect(documentText({ en: 'English', hi: 'हिन्दी' }, 'hi')).toBe('हिन्दी');
  expect(documentText({ en: 'English', hi: '  ' }, 'hi')).toBe('English');
  expect(documentText({}, 'en')).toBe('');
});
