import test from 'node:test';
import assert from 'node:assert/strict';
import { adField, adServerProblems, adToForm, adWithNewEnd, checkAdForm, emptyAd, endOnly } from '../lib/ad-form.js';
import { adAudienceText, adDestinationText, adPictureUrl, adScheduleText, adStatusText } from '../lib/ad-display.js';
import { messages } from '../lib/i18n.js';

const IMG = 'a1'.repeat(12);
const PIN = 'b2'.repeat(12);
const CUS = 'c3'.repeat(12);
const OFFER = 'd4'.repeat(12);
const good = () => ({
  ...emptyAd(),
  titleEn: ' Diwali offer ',
  titleHi: 'दिवाली ऑफ़र',
  imageAssetId: IMG,
  ctaEn: 'See offer',
  ctaHi: 'ऑफ़र देखें',
  destType: 'OFFER',
});

test('a draft needs the picture, both titles, both button texts and a destination kind, and nothing else', () => {
  const r = checkAdForm(good());
  assert.equal(r.ok, true);
  assert.deepEqual(r.body, {
    title: { en: 'Diwali offer', hi: 'दिवाली ऑफ़र' },
    imageAssetId: IMG,
    targeting: { customerTypes: [], customerIds: [], pinCodeIds: [] },
    cta: { label: { en: 'See offer', hi: 'ऑफ़र देखें' }, destinationType: 'OFFER' },
  });
  assert.ok(!('startsAt' in r.body) && !('endsAt' in r.body) && !('description' in r.body), 'blank optional boxes are left out');
  assert.ok(!('destinationId' in r.body.cta), 'a destination is not invented');
});

test('the empty form lists every box that is needed, with a reason for each', () => {
  const r = checkAdForm(emptyAd());
  assert.equal(r.ok, false);
  const got = r.problems.map((p) => `${p.field}:${p.reason}`).sort();
  assert.deepEqual(got, [
    'ctaEn:AD_BOTH_LANGUAGES',
    'ctaHi:AD_BOTH_LANGUAGES',
    'destType:DESTINATION_TYPE_REQUIRED',
    'imageAssetId:IMAGE_REQUIRED',
    'titleEn:AD_BOTH_LANGUAGES',
    'titleHi:AD_BOTH_LANGUAGES',
  ]);
});

test('the text may be left out, but if one language is written both are needed', () => {
  assert.equal(checkAdForm({ ...good(), descEn: 'Only English' }).problems[0].field, 'descHi');
  assert.equal(checkAdForm({ ...good(), descHi: 'केवल हिंदी' }).problems[0].field, 'descEn');
  const ok = checkAdForm({ ...good(), descEn: 'Eggs at a special rate', descHi: 'अंडे खास भाव पर' });
  assert.deepEqual(ok.body.description, { en: 'Eggs at a special rate', hi: 'अंडे खास भाव पर' });
  assert.equal(checkAdForm({ ...good(), titleEn: 'x'.repeat(201) }).problems[0].reason, 'NAME_TOO_LONG');
  assert.equal(checkAdForm({ ...good(), ctaHi: 'क'.repeat(101) }).problems[0].reason, 'LABEL_TOO_LONG');
  assert.equal(checkAdForm({ ...good(), descEn: 'x'.repeat(5001), descHi: 'y' }).problems[0].reason, 'AD_TEXT_TOO_LONG');
});

test('dates are India time, the end must follow the start, and either may wait', () => {
  const r = checkAdForm({ ...good(), from: '2026-12-20T09:30', until: '2027-01-20T21:00' });
  assert.equal(r.body.startsAt, '2026-12-20T09:30:00+05:30');
  assert.equal(r.body.endsAt, '2027-01-20T21:00:00+05:30');
  assert.equal(checkAdForm({ ...good(), until: '2027-01-20T21:00' }).ok, true);
  assert.deepEqual(checkAdForm({ ...good(), from: '2026-12-20T09:30', until: '2026-12-20T09:30' }).problems, [
    { field: 'until', reason: 'END_BEFORE_START' },
  ]);
  assert.deepEqual(checkAdForm({ ...good(), from: 'tomorrow' }).problems, [{ field: 'from', reason: 'DATE_NOT_VALID' }]);
});

test('the audience: customer types in a fixed order, ids must be 24-hex, at most 200 of each, and no duplicates are sent twice', () => {
  const r = checkAdForm({ ...good(), customerTypes: ['RESTAURANT', 'TRADER'], pinCodeIds: [PIN], customerIds: [CUS] });
  assert.deepEqual(r.body.targeting, { customerTypes: ['TRADER', 'RESTAURANT'], customerIds: [CUS], pinCodeIds: [PIN] });
  assert.deepEqual(checkAdForm({ ...good(), pinCodeIds: ['nope'] }).problems, [{ field: 'pinCodeIds', reason: 'ID_NOT_VALID' }]);
  const many = Array.from({ length: 201 }, (_, i) => String(i).padStart(24, '0'));
  assert.deepEqual(checkAdForm({ ...good(), customerIds: many }).problems, [{ field: 'customerIds', reason: 'LIST_TOO_LONG' }]);
});

test('the destination: an offer or product id is 24-hex, an app page is a short lower-case name; a blank id is left for publishing to ask', () => {
  assert.equal(checkAdForm({ ...good(), destId: OFFER }).body.cta.destinationId, OFFER);
  assert.deepEqual(checkAdForm({ ...good(), destId: 'offers' }).problems, [{ field: 'destId', reason: 'DESTINATION_ID_NOT_VALID' }]);
  const page = checkAdForm({ ...good(), destType: 'INTERNAL_PAGE', destId: 'offers/today' });
  assert.equal(page.body.cta.destinationId, 'offers/today');
  assert.equal(checkAdForm({ ...good(), destType: 'INTERNAL_PAGE', destId: 'Offers' }).ok, false);
  assert.equal(checkAdForm({ ...good(), destType: 'INTERNAL_PAGE', destId: '/offers' }).ok, false);
  assert.equal(checkAdForm({ ...good(), destType: 'WEBSITE' }).problems[0].reason, 'DESTINATION_TYPE_REQUIRED');
});

const STORED = {
  id: OFFER,
  version: 3,
  status: 'DRAFT',
  title: { en: 'Diwali offer', hi: 'दिवाली ऑफ़र' },
  description: { en: 'Eggs', hi: 'अंडे' },
  imageAssetId: IMG,
  targeting: { customerTypes: ['TRADER'], customerIds: [CUS], pinCodeIds: [PIN] },
  startsAt: '2026-12-20T04:00:00.000Z',
  endsAt: '2027-01-20T15:30:00.000Z',
  cta: { label: { en: 'See offer', hi: 'ऑफ़र देखें' }, destinationType: 'OFFER', destinationId: OFFER },
};

test('a stored advert round-trips through the form unchanged', () => {
  const form = adToForm(STORED);
  assert.equal(form.from, '2026-12-20T09:30');
  assert.equal(form.until, '2027-01-20T21:00');
  const r = checkAdForm(form);
  assert.equal(r.ok, true);
  assert.deepEqual(r.body.title, STORED.title);
  assert.deepEqual(r.body.description, STORED.description);
  assert.deepEqual(r.body.targeting, STORED.targeting);
  assert.deepEqual(r.body.cta, STORED.cta);
  assert.equal(new Date(r.body.startsAt).toISOString(), STORED.startsAt);
  assert.equal(new Date(r.body.endsAt).toISOString(), STORED.endsAt);
});

test('changing only the end time sends the whole banner back as it was read, with just the end replaced', () => {
  const body = adWithNewEnd({ ...STORED, status: 'ACTIVE' }, '2027-02-01T10:00');
  assert.equal(body.endsAt, '2027-02-01T10:00:00+05:30');
  assert.deepEqual(body.title, STORED.title);
  assert.deepEqual(body.description, STORED.description);
  assert.equal(body.imageAssetId, IMG);
  assert.deepEqual(body.targeting, STORED.targeting);
  assert.equal(body.startsAt, STORED.startsAt);
  assert.deepEqual(body.cta, STORED.cta);
  assert.ok(!('status' in body) && !('version' in body) && !('id' in body));
  const bare = adWithNewEnd(
    { ...STORED, description: undefined, startsAt: undefined, cta: { ...STORED.cta, destinationId: undefined } },
    '2027-02-01T10:00',
  );
  assert.ok(!('description' in bare) && !('startsAt' in bare) && !('destinationId' in bare.cta));
});

test('only a published or paused advert has just its end time editable', () => {
  const yes = ['SCHEDULED', 'ACTIVE', 'EXPIRED', 'PAUSED'];
  for (const status of yes) assert.equal(endOnly({ status }), true, status);
  for (const status of ['DRAFT', 'ARCHIVED']) assert.equal(endOnly({ status }), false, status);
});

test('the server refusals map to the boxes they belong to', () => {
  assert.equal(adField('cta.destinationId'), 'destId');
  assert.equal(adField('targeting.customerIds[3]'), 'customerIds');
  assert.equal(adField('startsAt'), 'from');
  assert.equal(adField('something.new'), 'form');
  assert.deepEqual(
    adServerProblems([
      { path: 'endsAt', message: 'END_IN_PAST' },
      { path: 'imageAssetId', message: 'IMAGE_NOT_AVAILABLE' },
    ]),
    [
      { field: 'until', reason: 'END_IN_PAST' },
      { field: 'imageAssetId', reason: 'IMAGE_NOT_AVAILABLE' },
    ],
  );
});

test('every reason the form or the server can give has words in both languages', () => {
  const reasons = new Set();
  for (const f of [
    emptyAd(),
    { ...good(), titleEn: 'x'.repeat(201), descEn: 'a' },
    { ...good(), destId: 'bad', from: 'x', pinCodeIds: ['z'] },
  ])
    for (const p of checkAdForm(f).problems ?? []) reasons.add(p.reason);
  for (const r of [
    'START_REQUIRED',
    'END_REQUIRED',
    'END_IN_PAST',
    'IMAGE_NOT_AVAILABLE',
    'DESTINATION_REQUIRED',
    'OFFER_NOT_PUBLISHED',
    'PRODUCT_NOT_PUBLISHED',
    'CUSTOMER_NOT_APPROVED',
    'PIN_CODE_NOT_FOUND',
    'BOTH_LANGUAGES_REQUIRED',
    'TARGETING_NOT_VALID',
    'CTA_NOT_VALID',
    'DESTINATION_TYPE_NOT_VALID',
    'DIFFERS_FROM_IF_MATCH',
    'REASON_LENGTH',
    'LIST_NOT_VALID',
    'CUSTOMER_TYPES_NOT_VALID',
  ])
    reasons.add(r);
  for (const lang of ['en', 'hi']) {
    for (const r of reasons) assert.ok(messages[lang][`cf_r_${r}`], `${lang} cf_r_${r}`);
    for (const c of ['AD_FIELDS_LOCKED', 'AD_NOT_EDITABLE', 'AD_NOT_PUBLISHABLE', 'AD_NOT_RUNNING', 'AD_ALREADY_ARCHIVED', 'AD_NOT_READY'])
      assert.ok(messages[lang][`cf_c_${c}`], `${lang} cf_c_${c}`);
  }
});

test('display: status, audience, schedule and destination are written in words, never as codes', () => {
  const t = messages.en;
  assert.equal(adStatusText(t, { status: 'ACTIVE' }), 'Live');
  assert.equal(adStatusText(t, { status: 'SCHEDULED' }), 'Scheduled');
  assert.equal(adStatusText(t, { status: 'MYSTERY' }), 'MYSTERY');
  assert.equal(adAudienceText(t, { targeting: {} }), 'Every customer');
  assert.equal(
    adAudienceText(t, { targeting: { customerTypes: ['TRADER', 'RESTAURANT'], pinCodeIds: [PIN], customerIds: [CUS, CUS] } }),
    'Trader, Restaurant; PIN codes: 1; Named customers: 2',
  );
  assert.equal(adScheduleText(t, {}, 'en'), 'No dates set');
  assert.match(adScheduleText(t, STORED, 'en'), /20 Dec 2026.* to .*20 Jan 2027/);
  assert.match(adScheduleText(t, { endsAt: STORED.endsAt }, 'en'), /^Until /);
  assert.equal(adDestinationText(t, { cta: {} }, {}), 'No destination set');
  assert.equal(adDestinationText(t, { cta: { destinationType: 'OFFER' } }, {}), 'Offer: not chosen');
  assert.equal(adDestinationText(t, STORED, { [OFFER]: 'Diwali 10%' }), 'Offer: Diwali 10%');
  assert.equal(adDestinationText(t, STORED, {}), `Offer: ${OFFER}`);
  assert.equal(adPictureUrl(IMG), `/bff/api/assets/${IMG}/content`);
});
