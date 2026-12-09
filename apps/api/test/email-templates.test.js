// Every email template renders in both languages and says what it must. (Wording quality is a human review item, P1-108.)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TEMPLATE_NAMES, humanDuration, render } from '../src/email/templates.js';

const DEVANAGARI = /[ऀ-ॿ]/;
const LINK = 'https://web.dummy-host.net/verify?token=abc123';
const WITH_LINK = ['verify_email', 'password_reset', 'handoff_verify_email'];
// Written once in both languages, because the draft has no language yet (D-0107).
const BILINGUAL = ['handoff_verify_email'];

test('templates: each one renders in English and Hindi with no gaps, and Hindi really is Devanagari', () => {
  assert.deepEqual([...TEMPLATE_NAMES].sort(), [
    'account_approved',
    'account_rejected',
    'details_in_use',
    'grievance_copy',
    'handoff_verify_email',
    'mfa_reset_notice',
    'password_reset',
    'verify_email',
  ]);
  for (const name of TEMPLATE_NAMES)
    for (const locale of ['en', 'hi']) {
      const m = render(name, locale, { link: LINK, expiresText: humanDuration(1440, locale) });
      assert.ok(m.subject.length > 5 && m.text.length > 40, `${name} ${locale}`);
      for (const bad of ['undefined', 'null', '[object', '${', 'NaN'])
        assert.ok(!m.subject.includes(bad) && !m.text.includes(bad), `${name} ${locale} ${bad}`);
      assert.ok(m.subject.includes('Kunal Poultry Farms'), 'brand in the subject');
      if (BILINGUAL.includes(name)) assert.ok(DEVANAGARI.test(m.text) && /Please confirm/.test(m.text), `${name} ${locale} both languages`);
      else assert.equal(DEVANAGARI.test(m.text), locale === 'hi', `${name} ${locale} script`);
      assert.ok(!m.text.includes('\t'));
      assert.equal(m.text.includes(LINK), WITH_LINK.includes(name), `${name} ${locale}: a link only where one is needed`);
    }
});

test('templates: durations read naturally; an unknown template or locale never produces a half-empty message', () => {
  assert.equal(humanDuration(1440, 'en'), '1 day');
  assert.equal(humanDuration(2880, 'en'), '2 days');
  assert.equal(humanDuration(120, 'en'), '2 hours');
  assert.equal(humanDuration(45, 'en'), '45 minutes');
  assert.equal(humanDuration(1440, 'hi'), '1 दिन');
  assert.equal(humanDuration(60, 'hi'), '1 घंटे');
  assert.equal(humanDuration(45, 'hi'), '45 मिनट');
  assert.throws(() => render('no_such_template', 'en'), /unknown email template/);
  assert.equal(
    render('verify_email', 'fr', { link: LINK, expiresText: '1 day' }).text.includes('Please confirm'),
    true,
    'other locales fall back to English',
  );
});

test('templates: the reset notice never carries the reason or any secret, and none of the texts ask for a password', () => {
  const m = render('mfa_reset_notice', 'en', { reason: 'SECRET-REASON', seed: 'SEED123' });
  assert.ok(!m.text.includes('SECRET-REASON') && !m.text.includes('SEED123'));
  for (const name of TEMPLATE_NAMES)
    for (const locale of ['en', 'hi']) {
      const { text } = render(name, locale, { link: LINK, expiresText: '1 day' });
      assert.ok(!/send (us )?your password|reply with your password|अपना पासवर्ड भेज/i.test(text), `${name} ${locale}`);
    }
});

test('templates: the decision emails never carry the rejection reason or any profile detail', () => {
  for (const name of ['account_approved', 'account_rejected'])
    for (const locale of ['en', 'hi']) {
      const m = render(name, locale, { reason: 'SECRET-REASON', fullName: 'SECRET-NAME', email: 'secret@example.test' });
      assert.ok(
        !m.text.includes('SECRET-REASON') && !m.text.includes('SECRET-NAME') && !m.text.includes('secret@example.test'),
        `${name} ${locale}`,
      );
    }
});
