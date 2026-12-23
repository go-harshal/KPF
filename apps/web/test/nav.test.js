import test from 'node:test';
import assert from 'node:assert/strict';
import { POLICY } from '@kpf/shared/authz-policy';
import { NAV_GROUPS, canOpen, navFor } from '../lib/nav.js';

const ids = (role) => navFor(role).flatMap((g) => g.items.map((i) => i.id));

test('every navigation entry names a function that exists in the authorisation policy', () => {
  for (const g of NAV_GROUPS)
    for (const i of g.items) for (const f of [i.fn].flat()) assert.ok(POLICY[f], `${i.id}: unknown function ${f}`);
});

test('entry ids and addresses are unique', () => {
  const all = NAV_GROUPS.flatMap((g) => g.items);
  assert.equal(new Set(all.map((i) => i.id)).size, all.length);
  assert.equal(new Set(all.map((i) => i.href)).size, all.length);
});

test('the menu follows the policy: each shown entry is readable by the role, each hidden entry is not', () => {
  for (const role of ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING']) {
    const shown = new Set(ids(role));
    for (const g of NAV_GROUPS) for (const i of g.items) assert.equal(shown.has(i.id), canOpen(role, i.fn, i.levels), `${role} / ${i.id}`);
  }
});

test('Super Admin sees every entry; Marketing sees far fewer and no money or settings screens', () => {
  assert.equal(ids('SUPER_ADMIN').length, NAV_GROUPS.flatMap((g) => g.items).length);
  const m = ids('MARKETING');
  assert.ok(m.length < ids('SUPER_ADMIN').length / 2);
  for (const hidden of ['prices', 'refunds', 'settings', 'audit', 'users', 'dataCentre']) assert.ok(!m.includes(hidden), hidden);
});

test('an unknown role sees nothing; only the screens that exist are marked built', () => {
  assert.deepEqual(navFor('NOBODY'), []);
  const built = NAV_GROUPS.flatMap((g) => g.items).filter((i) => i.built);
  assert.deepEqual(
    built.map((i) => i.id),
    [
      'dashboard',
      'onboarding',
      'customers',
      'users',
      'geography',
      'pinAssignments',
      'products',
      'prices',
      'offers',
      'advertisements',
      'content',
      'inventory',
      'orders',
      'cash',
      'payments',
      'refunds',
      'ledgers',
      'books',
      'reports',
      'tickets',
      'grievances',
      'privacy',
      'notifications',
      'audit',
      'dataCentre',
      'settings',
    ],
  );
});

test('only Super Admin and General Manager may decide orders (the buttons follow the policy the API enforces)', () => {
  const decide = (role) => canOpen(role, 'orders', ['decide']);
  assert.deepEqual(['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING', 'NOBODY', null].map(decide), [
    true,
    true,
    false,
    false,
    false,
    false,
  ]);
});

test('only Super Admin and General Manager may publish or unpublish products (the buttons follow the policy)', () => {
  const write = (role) => canOpen(role, 'catalogue', ['write']);
  assert.deepEqual(['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING', 'NOBODY', null].map(write), [
    true,
    true,
    false,
    false,
    false,
    false,
  ]);
});

test('only Super Admin gets the add and edit buttons for areas and PIN codes; the others read', () => {
  const write = (role) => canOpen(role, 'areaPin', ['write']);
  const read = (role) => canOpen(role, 'areaPin', ['read']);
  assert.deepEqual(['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING'].map(write), [true, false, false, false]);
  assert.deepEqual(['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER'].map(read), [true, true, true]);
});

test('Super Admin, General Manager and Assistant Manager see the stock screens; Marketing does not', () => {
  const read = (role) => canOpen(role, 'inventory', ['read']);
  assert.deepEqual(['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING', 'NOBODY'].map(read), [
    true,
    true,
    true,
    false,
    false,
  ]);
  assert.ok(ids('ASSISTANT_MANAGER').includes('inventory'));
  assert.ok(!ids('MARKETING').includes('inventory'));
});

test('only Super Admin and General Manager get the Record receipt button; Assistant Manager reads stock only', () => {
  const create = (role) => canOpen(role, 'inventory', ['create']);
  assert.deepEqual(['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING', 'NOBODY', null].map(create), [
    true,
    true,
    false,
    false,
    false,
    false,
  ]);
});

test('Marketing may read customers (own scope) but only Super Admin and General Manager get the edit button', () => {
  const read = (role) => canOpen(role, 'endUsers', ['read']);
  const write = (role) => canOpen(role, 'endUsers', ['write']);
  const roles = ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING', 'NOBODY'];
  assert.deepEqual(roles.map(read), [true, true, true, true, false]);
  assert.deepEqual(roles.map(write), [true, true, false, false, false]);
  assert.ok(ids('MARKETING').includes('customers'));
});

test('only Super Admin and General Manager may change content; Assistant Manager reads; Marketing has no Content screen', () => {
  const write = (role) => canOpen(role, 'cms', ['write']);
  const read = (role) => canOpen(role, 'cms', ['read']);
  assert.deepEqual(['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING', 'NOBODY', null].map(write), [
    true,
    true,
    false,
    false,
    false,
    false,
  ]);
  assert.deepEqual(['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING', 'NOBODY', null].map(read), [
    true,
    true,
    true,
    false,
    false,
    false,
  ]);
});

test('base prices: Super Admin and General Manager create, edit and publish; Assistant Manager only reads; Marketing sees nothing', () => {
  const levels = (role) => ['read', 'create', 'write', 'decide'].map((l) => canOpen(role, 'basePrice', [l]));
  assert.deepEqual(levels('SUPER_ADMIN'), [true, true, true, true]);
  assert.deepEqual(levels('GENERAL_MANAGER'), [true, true, true, true]);
  assert.deepEqual(levels('ASSISTANT_MANAGER'), [true, false, false, false]);
  assert.deepEqual(levels('MARKETING'), [false, false, false, false]);
  assert.deepEqual(levels('NOBODY'), [false, false, false, false]);
});

test('offers: Super Admin and General Manager create, edit and give; only they take back; Assistant Manager and Marketing read; Marketing may give one of its own', () => {
  const coupons = (role) => ['read', 'create', 'write'].map((l) => canOpen(role, 'coupons', [l]));
  const given = (role) => ['read', 'create', 'decide'].map((l) => canOpen(role, 'couponAssignments', [l]));
  assert.deepEqual(coupons('SUPER_ADMIN'), [true, true, true]);
  assert.deepEqual(coupons('GENERAL_MANAGER'), [true, true, true]);
  assert.deepEqual(coupons('ASSISTANT_MANAGER'), [true, false, false]);
  assert.deepEqual(coupons('MARKETING'), [true, false, false]);
  assert.deepEqual(given('SUPER_ADMIN'), [true, true, true]);
  assert.deepEqual(given('GENERAL_MANAGER'), [true, true, true]);
  assert.deepEqual(given('ASSISTANT_MANAGER'), [true, false, false]);
  assert.deepEqual(given('MARKETING'), [true, true, false]);
  assert.deepEqual(coupons('NOBODY'), [false, false, false]);
});

test('advertisements: Super Admin and General Manager create and change; only Super Admin archives; Assistant Manager reads; Marketing has no access', () => {
  const grants = (role) => ['read', 'create', 'write', 'delete'].map((level) => canOpen(role, 'advertisements', [level]));
  assert.deepEqual(grants('SUPER_ADMIN'), [true, true, true, true]);
  assert.deepEqual(grants('GENERAL_MANAGER'), [true, true, true, false]);
  assert.deepEqual(grants('ASSISTANT_MANAGER'), [true, false, false, false]);
  assert.deepEqual(grants('MARKETING'), [false, false, false, false]);
  assert.deepEqual(grants(null), [false, false, false, false]);
});

test('menu and buttons hide what was taken away from the person, and nothing else (D-0268)', () => {
  const access = {
    role: 'GENERAL_MANAGER',
    restrictions: [
      { area: 'catalogue', access: 'VIEW_ONLY' },
      { area: 'tickets', access: 'NONE' },
    ],
  };
  assert.equal(canOpen(access, 'catalogue'), true);
  assert.equal(canOpen(access, 'catalogue', ['write']), false);
  assert.equal(canOpen(access, 'tickets'), false);
  assert.equal(canOpen(access, 'orders', ['write']), true);
  assert.equal(canOpen('GENERAL_MANAGER', 'tickets'), true);
  const ids = navFor(access).flatMap((g) => g.items.map((i) => i.id));
  assert.equal(ids.includes('tickets'), false);
  assert.equal(ids.includes('products'), true);
});
