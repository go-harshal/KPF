// Waiting changes on products and categories (PRD 9.4; D-0275): what the screens start from and what they offer.
import assert from 'node:assert/strict';
import test from 'node:test';
import { asEdited, canBringBack, CATEGORY_ROWS, PRODUCT_ROWS } from '../lib/catalogue-changes.js';
import { messages } from '../lib/i18n.js';

test('an edit form starts from the waiting change, and a removed optional field does not come back from the live record', () => {
  const live = {
    id: 'p1',
    sku: 'S1',
    name: { en: 'Old', hi: 'पुराना' },
    description: { en: 'Live text', hi: 'लाइव' },
    taxCode: '0207',
    pendingChanges: { fields: ['name', 'description', 'taxCode'], content: { name: { en: 'New', hi: 'नया' } } },
  };
  const next = asEdited(live);
  assert.deepEqual(next.name, { en: 'New', hi: 'नया' });
  assert.equal(next.description, undefined);
  assert.equal(next.taxCode, undefined);
  assert.equal(next.sku, 'S1'); // not part of the content: it stays
});

test('a record with nothing waiting, or with only the fact that something waits (a list), is used as it is', () => {
  const live = { id: 'c1', name: { en: 'A', hi: 'अ' } };
  assert.equal(asEdited(live), live);
  const listed = { ...live, pendingChanges: { fields: ['name'] } };
  assert.equal(asEdited(listed), listed);
  assert.equal(asEdited(null), null);
});

test('every version but the live one is offered for restore', () => {
  assert.equal(canBringBack({ current: true }), false);
  assert.equal(canBringBack({ current: false }), true);
});

test('every field a screen compares has a name in both languages', () => {
  for (const lang of ['en', 'hi'])
    for (const field of [...PRODUCT_ROWS, ...CATEGORY_ROWS]) assert.ok(messages[lang][`cv_f_${field}`], `${lang} cv_f_${field}`);
});

test('every reason a timed publication can fail for has words in both languages', () => {
  // What the server can put into scheduleProblems or PUBLISH_BLOCKED for a product or a category.
  const codes = [
    'PIN_CODE_NOT_ACTIVE',
    'IMAGE_NOT_AVAILABLE',
    'PARENT_NOT_PUBLISHED',
    'TOO_DEEP',
    'HAS_CHILDREN',
    'SCHEDULER_NOT_ALLOWED',
    'CATEGORY_NOT_PUBLISHED',
    'UNIT_NOT_ACTIVE',
    'TAX_CODE_MISSING',
    'GST_RATE_MISSING',
    'NO_CUSTOMER_TYPE',
    'NO_PIN_CODE',
    'NO_ACTIVE_VARIANT',
  ];
  for (const lang of ['en', 'hi']) for (const c of codes) assert.ok(messages[lang][`prdd_problem_${c}`], `${lang} prdd_problem_${c}`);
});
