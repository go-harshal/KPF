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
