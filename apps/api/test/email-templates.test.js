// Every email template renders in both languages and says what it must. (Wording quality is a human review item, P1-108.)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TEMPLATE_NAMES, humanDuration, render } from '../src/email/templates.js';

const DEVANAGARI = /[ऀ-ॿ]/;
const LINK = 'https://web.dummy-host.net/verify?token=abc123';
const WITH_LINK = ['verify_email', 'password_reset', 'handoff_verify_email', 'staff_invite', 'staff_password_reset'];
// Written once in both languages, because the draft or the new staff member has no language yet (D-0107, D-0188). Each says what its English half must say.
const BILINGUAL = {
  handoff_verify_email: /Please confirm/,
  staff_invite: /You have been invited/,
  staff_password_reset: /request to reset/,
  staff_password_changed: /just changed/,
  mfa_requirement_on: /switched on two-step verification/,
  mfa_requirement_off: /switched off the two-step verification/,
};

test('templates: each one renders in English and Hindi with no gaps, and Hindi really is Devanagari', () => {
  assert.deepEqual([...TEMPLATE_NAMES].sort(), [
    'account_approved',
    'account_deactivated',
    'account_reactivated',
    'account_rejected',
    'account_suspended',
    'details_in_use',
    'grievance_copy',
    'handoff_verify_email',
    'mfa_requirement_off',
    'mfa_requirement_on',
    'mfa_reset_notice',
    'password_changed',
    'password_reset',
    'staff_invite',
    'staff_password_changed',
    'staff_password_reset',
    'verify_email',
  ]);
  for (const name of TEMPLATE_NAMES)
    for (const locale of ['en', 'hi']) {
      const m = render(name, locale, { link: LINK, expiresText: humanDuration(1440, locale) });
      assert.ok(m.subject.length > 5 && m.text.length > 40, `${name} ${locale}`);
      for (const bad of ['undefined', 'null', '[object', '${', 'NaN'])
        assert.ok(!m.subject.includes(bad) && !m.text.includes(bad), `${name} ${locale} ${bad}`);
      assert.ok(m.subject.includes('Kunal Poultry Farms'), 'brand in the subject');
      if (BILINGUAL[name]) assert.ok(DEVANAGARI.test(m.text) && BILINGUAL[name].test(m.text), `${name} ${locale} both languages`);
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
  for (const name of ['account_approved', 'account_rejected', 'account_suspended', 'account_deactivated', 'account_reactivated'])
    for (const locale of ['en', 'hi']) {
      const m = render(name, locale, { reason: 'SECRET-REASON', fullName: 'SECRET-NAME', email: 'secret@example.test' });
      assert.ok(
        !m.text.includes('SECRET-REASON') && !m.text.includes('SECRET-NAME') && !m.text.includes('secret@example.test'),
        `${name} ${locale}`,
      );
    }
});

test('templates: the staff invitation names the person, shows both durations, keeps the token after the # and never holds a password', () => {
  const link = 'https://portal.dummy-host.net/activate#token=abc123';
  const m = render('staff_invite', 'en', { link, expiresMinutes: 1440, fullName: ' Asha Verma ' });
  assert.ok(m.text.startsWith('Hello Asha Verma,'));
  assert.ok(m.text.includes('expires in 1 day') && m.text.includes('1 दिन'), 'both languages state the time');
  assert.equal(m.text.split(link).length - 1, 2, 'the link appears once per language');
  assert.ok(!m.text.includes('?token='), 'the token is never in the query string');
  assert.ok(/at least 14 characters/.test(m.text) && !/your password is|temporary password/i.test(m.text));
  // Without a name or minutes it still reads whole.
  const bare = render('staff_invite', 'hi', { link, expiresText: '1 day' });
  assert.ok(bare.text.startsWith('Hello,') && !bare.text.includes('undefined'));
});

test('templates: the staff reset e-mail carries the link after the # and both durations; the changed notice has no link and no secret', () => {
  const link = 'https://portal.dummy-host.net/reset-password#token=abc123';
  const m = render('staff_password_reset', 'en', { link, expiresMinutes: 30, fullName: 'Asha Verma' });
  assert.ok(m.text.startsWith('Hello Asha Verma,'));
  assert.ok(m.text.includes('expires in 30 minutes') && m.text.includes('30 मिनट'), 'both languages state the time');
  assert.equal(m.text.split(link).length - 1, 2, 'the link appears once per language');
  assert.ok(!m.text.includes('?token='), 'the token is never in the query string');
  assert.ok(!/temporary password|your new password is/i.test(m.text));
  const bare = render('staff_password_reset', 'hi', { link, expiresText: '30 minutes' });
  assert.ok(bare.text.startsWith('Hello,') && !bare.text.includes('undefined'));
  const done = render('staff_password_changed', 'en', {
    fullName: 'Asha Verma',
    link: 'https://must-not-appear.test',
    password: 'SECRET-PW',
  });
  assert.ok(!done.text.includes('https://') && !done.text.includes('SECRET-PW') && done.text.includes('Asha Verma'));
});

test('templates: the two-step verification notices name the person, say what changes, and carry no link and no secret', () => {
  for (const name of ['mfa_requirement_on', 'mfa_requirement_off']) {
    const m = render(name, 'en', {
      fullName: 'Ravi Kumar',
      link: 'https://must-not-appear.test',
      seed: 'SEED123',
      reason: 'SECRET-REASON',
    });
    assert.ok(m.text.startsWith('Hello Ravi Kumar,'), name);
    assert.ok(
      !m.text.includes('https://') && !m.text.includes('SEED123') && !m.text.includes('SECRET-REASON'),
      `${name} holds nothing private`,
    );
    assert.ok(/signed out of every device/.test(m.text) && DEVANAGARI.test(m.text), `${name} says both things in both languages`);
    assert.ok(render(name, 'hi', {}).text.startsWith('Hello,'), `${name} reads whole without a name`);
  }
  assert.ok(
    /authenticator app/.test(render('mfa_requirement_on', 'en', {}).text) && /six-digit/.test(render('mfa_requirement_on', 'en', {}).text),
  );
  assert.ok(/will not be asked to set up/.test(render('mfa_requirement_off', 'en', {}).text));
  assert.notEqual(render('mfa_requirement_on', 'en', {}).subject, render('mfa_requirement_off', 'en', {}).subject);
});
