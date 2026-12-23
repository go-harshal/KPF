// The WhatsApp destination form (PRD 17.4). The API checks the same rules again.
export const MAX_MESSAGE = 200;
const NUMBER = /^\+[1-9][0-9]{9,14}$/;
const CONTROL = /[\u0000-\u001F\u007F]/;

/** { ok, value } or { ok: false, problem: 'number' | 'message' }. A 10-digit Indian mobile number is taken as +91. */
export function checkContactForm({ number, en, hi }) {
  let digits = String(number ?? '').replace(/[\s-]/g, '');
  if (/^[6-9][0-9]{9}$/.test(digits)) digits = `+91${digits}`;
  if (!NUMBER.test(digits)) return { ok: false, problem: 'number' };
  const message = {};
  for (const [lang, raw] of [
    ['en', en],
    ['hi', hi],
  ]) {
    const text = String(raw ?? '').trim();
    if (text.length > MAX_MESSAGE || CONTROL.test(text)) return { ok: false, problem: 'message' };
    if (text !== '') message[lang] = text;
  }
  if (!message.en) return { ok: false, problem: 'message' };
  return { ok: true, value: { number: digits, message } };
}

/** The collection hours form: two HH:MM times, the first earlier, and an optional same-day cut-off before closing. */
export function checkHoursForm({ opens, closes, sameDayCutoff = '' }) {
  const time = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!time.test(opens ?? '') || !time.test(closes ?? '') || opens >= closes) return { ok: false, problem: 'hours' };
  if (!sameDayCutoff) return { ok: true, value: { opens, closes } };
  if (!time.test(sameDayCutoff) || sameDayCutoff >= closes) return { ok: false, problem: 'cutoff' };
  return { ok: true, value: { opens, closes, sameDayCutoff } };
}

/** The advance-order form: on or off, 1 to 60 days ahead, and an optional line for customers. */
export function checkAdvanceForm({ enabled, days, en = '', hi = '' }) {
  const n = Number(days);
  if (!/^\d{1,2}$/.test(String(days).trim()) || n < 1 || n > 60) return { ok: false, problem: 'days' };
  const note = {};
  for (const [lang, raw] of [
    ['en', en],
    ['hi', hi],
  ]) {
    const text = String(raw ?? '').trim();
    if (text.length > MAX_MESSAGE || CONTROL.test(text)) return { ok: false, problem: 'message' };
    if (text !== '') note[lang] = text;
  }
  if (note.hi && !note.en) return { ok: false, problem: 'message' };
  return { ok: true, value: { enabled, maxDaysAhead: n, note } };
}

/** The closure form: days as YYYY-MM-DD and one line per language. { ok, value } or { ok: false, problem: 'date' | 'message' }. */
export function checkClosuresForm({ dates, en, hi }) {
  if (dates.length > 60 || !dates.every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))) return { ok: false, problem: 'date' };
  const note = {};
  for (const [lang, raw] of [
    ['en', en],
    ['hi', hi],
  ]) {
    const text = String(raw ?? '').trim();
    if (text.length > MAX_MESSAGE || CONTROL.test(text)) return { ok: false, problem: 'message' };
    if (text !== '') note[lang] = text;
  }
  if (note.hi && !note.en) return { ok: false, problem: 'message' };
  return { ok: true, value: { dates: [...new Set(dates)].sort(), note } };
}

/** One category per line: "English" or "English | Hindi". { ok, value } or { ok: false }. */
export function checkCategoriesForm(text) {
  const categories = String(text ?? '')
    .split('\n')
    .map((line) => line.split('|').map((part) => part.trim()))
    .filter((parts) => parts.some((part) => part !== ''));
  if (categories.length < 1 || categories.length > 12) return { ok: false };
  if (categories.some(([en, hi = '', ...rest]) => !en || rest.length > 0 || en.length > 60 || hi.length > 60)) return { ok: false };
  if (new Set(categories.map(([en]) => en.toLowerCase())).size !== categories.length) return { ok: false };
  return { ok: true, value: { categories: categories.map(([en, hi]) => (hi ? { en, hi } : { en })) } };
}

export const categoriesText = (list) => list.map((c) => (c.hi ? `${c.en} | ${c.hi}` : c.en)).join('\n');

/** Two lists of ticket stages, one per line as for categories; either may be empty. 12 in all, no repeats. */
export function checkStagesForm(shown, internal) {
  const stages = [];
  for (const [text, customerSees] of [
    [shown, true],
    [internal, false],
  ]) {
    if (String(text ?? '').trim() === '') continue;
    const checked = checkCategoriesForm(text);
    if (!checked.ok) return { ok: false };
    stages.push(...checked.value.categories.map((c) => ({ ...c, customerSees })));
  }
  if (stages.length > 12 || new Set(stages.map((c) => c.en.toLowerCase())).size !== stages.length) return { ok: false };
  return { ok: true, value: { stages } };
}

export const stagesText = (stages, customerSees) => categoriesText(stages.filter((x) => x.customerSees === customerSees));
