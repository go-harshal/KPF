import assert from 'node:assert/strict';
import test from 'node:test';
import { checkContactForm } from '../lib/contact-rules.js';

test('WhatsApp setting: a ten-digit Indian mobile gets +91, English is required, Hindi is optional', () => {
  assert.deepEqual(checkContactForm({ number: '98765 43210', en: ' Hello ', hi: '' }), {
    ok: true,
    value: { number: '+919876543210', message: { en: 'Hello' } },
  });
  assert.deepEqual(checkContactForm({ number: '+91-98765-43210', en: 'Hi', hi: 'नमस्ते' }).value.message, { en: 'Hi', hi: 'नमस्ते' });
  for (const number of ['', '12345', '1234567890', '0987654321', 'abc'])
    assert.deepEqual(checkContactForm({ number, en: 'Hi' }), { ok: false, problem: 'number' }, number);
  for (const en of ['', '  ', 'x'.repeat(201), 'two\nlines'])
    assert.deepEqual(checkContactForm({ number: '9876543210', en }), { ok: false, problem: 'message' }, en);
});

import {
  categoriesText,
  checkAdvanceForm,
  checkCategoriesForm,
  checkClosuresForm,
  checkHoursForm,
  checkStagesForm,
  stagesText,
} from '../lib/contact-rules.js';

test('collection hours need two times with the first earlier', () => {
  assert.deepEqual(checkHoursForm({ opens: '09:30', closes: '18:00' }), { ok: true, value: { opens: '09:30', closes: '18:00' } });
  for (const bad of [
    { opens: '18:00', closes: '09:00' },
    { opens: '', closes: '18:00' },
    { opens: '9:00', closes: '18:00' },
  ])
    assert.equal(checkHoursForm(bad).ok, false);
  const hours = { opens: '09:00', closes: '18:00' };
  assert.deepEqual(checkHoursForm({ ...hours, sameDayCutoff: '15:00' }).value, { ...hours, sameDayCutoff: '15:00' });
  assert.deepEqual(checkHoursForm({ ...hours, sameDayCutoff: '18:00' }), { ok: false, problem: 'cutoff' });
});

test('closed days are sorted without repeats; a Hindi note needs an English one', () => {
  assert.deepEqual(checkClosuresForm({ dates: ['2027-02-01', '2027-01-26', '2027-02-01'], en: ' Closed ', hi: '' }).value, {
    dates: ['2027-01-26', '2027-02-01'],
    note: { en: 'Closed' },
  });
  assert.equal(checkClosuresForm({ dates: [], en: '', hi: 'बंद' }).problem, 'message');
  assert.equal(checkClosuresForm({ dates: ['soon'], en: '', hi: '' }).problem, 'date');
});

test('categories are one per line with an optional Hindi name; repeats and empty lists are refused', () => {
  const ok = checkCategoriesForm(' Order issue | ऑर्डर \n\nFeed\n');
  assert.deepEqual(ok.value.categories, [{ en: 'Order issue', hi: 'ऑर्डर' }, { en: 'Feed' }]);
  assert.equal(categoriesText(ok.value.categories), 'Order issue | ऑर्डर\nFeed');
  for (const bad of ['', 'a\nA', '| हिंदी', 'a|b|c', 'x'.repeat(61)]) assert.equal(checkCategoriesForm(bad).ok, false, bad);
});

test('P1-752 advance orders: a whole number of days from 1 to 60; a Hindi note needs an English one', () => {
  assert.deepEqual(checkAdvanceForm({ enabled: true, days: ' 14 ', en: ' Ask early ', hi: '' }).value, {
    enabled: true,
    maxDaysAhead: 14,
    note: { en: 'Ask early' },
  });
  for (const days of ['', '0', '61', '2.5', 'ten', '-1'])
    assert.equal(checkAdvanceForm({ enabled: true, days, en: '', hi: '' }).problem, 'days', days);
  assert.equal(checkAdvanceForm({ enabled: false, days: '7', en: '', hi: 'पहले' }).problem, 'message');
});

test('P1-754 ticket stages: two lists, either may be empty; at most 12 and no repeats across them', () => {
  const made = checkStagesForm('In progress | काम जारी\n', '  Waiting for the store');
  assert.deepEqual(made.value.stages, [
    { en: 'In progress', hi: 'काम जारी', customerSees: true },
    { en: 'Waiting for the store', customerSees: false },
  ]);
  assert.equal(stagesText(made.value.stages, true), 'In progress | काम जारी');
  assert.equal(stagesText(made.value.stages, false), 'Waiting for the store');
  assert.deepEqual(checkStagesForm('', '').value, { stages: [] });
  assert.equal(checkStagesForm('Same', 'same').ok, false);
  const many = (from) => Array.from({ length: 7 }, (_, i) => `Stage ${from + i}`).join('\n');
  assert.equal(checkStagesForm(many(0), many(10)).ok, false);
});
