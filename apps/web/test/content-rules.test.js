import assert from 'node:assert/strict';
import { test } from 'node:test';
import { annotateVersions, cleanKey, contentProblems, KNOWN_KEYS, scheduleIso, scheduleProblem, versionOf } from '../lib/content-rules.js';

test('a content key is 1 to 64 lower-case letters, digits, hyphen or underscore, starting with a letter or digit', () => {
  assert.equal(cleanKey(' home-banner '), 'home-banner');
  assert.equal(cleanKey('terms'), 'terms');
  for (const bad of ['', 'Terms', '-x', '_x', 'a b', 'a/b', 'a.b', 'x'.repeat(65), undefined, 'हिन्दी'])
    assert.equal(cleanKey(bad), null, String(bad));
  assert.equal(cleanKey('x'.repeat(64)), 'x'.repeat(64));
  assert.deepEqual([...KNOWN_KEYS], ['terms', 'privacy', 'contact']);
});

test('English is required, Hindi may be empty, both are limited to 50,000 characters and no control characters', () => {
  assert.deepEqual(contentProblems({ en: 'Text', hi: '' }), []);
  assert.deepEqual(contentProblems({ en: '   ', hi: 'हिन्दी' }), [{ field: 'en', code: 'ENGLISH_REQUIRED' }]);
  assert.deepEqual(contentProblems({ en: 'a'.repeat(50001), hi: 'b'.repeat(50001) }), [
    { field: 'en', code: 'TEXT_TOO_LONG' },
    { field: 'hi', code: 'TEXT_TOO_LONG' },
  ]);
  assert.deepEqual(contentProblems({ en: 'a'.repeat(50000), hi: '' }), []);
  assert.deepEqual(contentProblems({ en: 'ok\u0000', hi: 'x\u0007' }), [
    { field: 'en', code: 'CONTROL_CHARACTERS' },
    { field: 'hi', code: 'CONTROL_CHARACTERS' },
  ]);
  assert.deepEqual(contentProblems({ en: 'line one\nline two\ttabbed', hi: '' }), []);
});

test('the version is read out of an ETag', () => {
  assert.equal(versionOf('"3"'), 3);
  assert.equal(versionOf('W/"12"'), 12);
  for (const bad of ['3', '"x"', '""', null, undefined, '"1234567890"']) assert.equal(versionOf(bad), null, String(bad));
});

test('the live version is the newest one whose time has come; later ones are scheduled; the draft stays a draft', () => {
  const now = new Date('2026-12-11T10:00:00Z');
  const items = [
    { status: 'DRAFT', version: 9 },
    { status: 'PUBLISHED', version: 4, publishedAt: '2026-12-20T00:00:00Z' },
    { status: 'PUBLISHED', version: 3, publishedAt: '2026-12-10T00:00:00Z' },
    { status: 'PUBLISHED', version: 2, publishedAt: '2026-12-01T00:00:00Z' },
    { status: 'PUBLISHED', version: 1, publishedAt: '2026-11-01T00:00:00Z' },
  ];
  assert.deepEqual(
    annotateVersions(items, now).map((v) => v.state),
    ['DRAFT', 'SCHEDULED', 'LIVE', 'EARLIER', 'EARLIER'],
  );
  assert.deepEqual(annotateVersions([], now), []);
  assert.deepEqual(
    annotateVersions([{ status: 'PUBLISHED', version: 1, publishedAt: '2027-01-01T00:00:00Z' }], now).map((v) => v.state),
    ['SCHEDULED'],
    'nothing is live yet',
  );
  // two versions that go live at the same moment: the higher number wins, like the API's tie-break
  assert.deepEqual(
    annotateVersions(
      [
        { status: 'PUBLISHED', version: 6, publishedAt: '2026-12-10T00:00:00Z' },
        { status: 'PUBLISHED', version: 5, publishedAt: '2026-12-10T00:00:00Z' },
      ],
      now,
    ).map((v) => v.state),
    ['LIVE', 'EARLIER'],
  );
});

test('a scheduled time typed in the box is Indian time, in the future and within a year', () => {
  assert.equal(scheduleIso('2026-12-20T09:30'), '2026-12-20T09:30:00+05:30');
  assert.equal(new Date(scheduleIso('2026-12-20T09:30')).toISOString(), '2026-12-20T04:00:00.000Z');
  for (const bad of ['', 'tomorrow', '2026-12-20', '2026-13-40T09:30', null]) assert.equal(scheduleIso(bad), null, String(bad));
  const now = new Date('2026-12-11T10:00:00Z');
  assert.equal(scheduleProblem('2026-12-20T09:30', now), null);
  assert.equal(scheduleProblem('2026-12-11T15:00', now), 'MUST_BE_IN_THE_NEXT_YEAR', 'that time has passed in India (10:00Z is 15:30 IST)');
  assert.equal(scheduleProblem('2026-12-11T15:31', now), null);
  assert.equal(scheduleProblem('2028-01-01T00:00', now), 'MUST_BE_IN_THE_NEXT_YEAR');
  assert.equal(scheduleProblem('nonsense', now), 'DATE_NOT_VALID');
});

import { previewText } from '../lib/content-rules.js';

test('the preview shows each language as a reader sees it, falling back when one is empty', () => {
  assert.equal(previewText({ en: ' Hello ', hi: 'नमस्ते' }, 'hi'), 'नमस्ते');
  assert.equal(previewText({ en: 'Hello', hi: '  ' }, 'hi'), 'Hello');
  assert.equal(previewText({ en: '', hi: '' }, 'en'), '');
});
