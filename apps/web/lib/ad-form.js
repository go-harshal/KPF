// The advertisement (banner) form: what the person typed -> the request body, and back.
// Mirrors the API's own field checks (apps/api/src/services/ad-service.js, checkAd); the server still decides, and a draft is published
// only when it lists nothing missing. A banner needs its picture before it can even be saved as a draft (the contract requires an image),
// but its dates and destination may wait. Nothing is filled in for the person: no date, no destination, no audience.
// An advert is saved as a whole (PATCH carries the whole banner), so a blank optional box clears that value on a draft.
import { bilingual } from './catalogue-form.js';
import { scheduleIso } from './content-rules.js';
import { istLocal, CUSTOMER_TYPES } from './price-form.js';

export { CUSTOMER_TYPES };

/** Where a banner can send the customer. The contract has these three. */
export const AD_DESTINATIONS = Object.freeze(['OFFER', 'PRODUCT', 'INTERNAL_PAGE']);
export const MAX_TARGETS = 200;
const HEX_ID = /^[0-9a-f]{24}$/;
const PAGE_NAME = /^[a-z0-9][a-z0-9_/-]{0,99}$/;
const trim = (v) => String(v ?? '').trim();

export const emptyAd = () => ({
  titleEn: '',
  titleHi: '',
  descEn: '',
  descHi: '',
  imageAssetId: '',
  customerTypes: [],
  pinCodeIds: [],
  customerIds: [],
  from: '',
  until: '',
  ctaEn: '',
  ctaHi: '',
  destType: '',
  destId: '',
});

/** An advert as the API returned it -> the boxes of the form (an edit starts from exactly what is stored). */
export const adToForm = (a) => ({
  titleEn: a.title?.en ?? '',
  titleHi: a.title?.hi ?? '',
  descEn: a.description?.en ?? '',
  descHi: a.description?.hi ?? '',
  imageAssetId: a.imageAssetId ?? '',
  customerTypes: [...(a.targeting?.customerTypes ?? [])],
  pinCodeIds: [...(a.targeting?.pinCodeIds ?? [])],
  customerIds: [...(a.targeting?.customerIds ?? [])],
  from: a.startsAt ? istLocal(a.startsAt) : '',
  until: a.endsAt ? istLocal(a.endsAt) : '',
  ctaEn: a.cta?.label?.en ?? '',
  ctaHi: a.cta?.label?.hi ?? '',
  destType: a.cta?.destinationType ?? '',
  destId: a.cta?.destinationId ?? '',
});

/**
 * A stored advert as the whole request the PATCH wants, with only the end time replaced. Used to change the end of a published or paused
 * banner: everything else goes back exactly as it was read, because the server refuses any other change to a published banner.
 */
export function adWithNewEnd(a, untilLocal) {
  const until = scheduleIso(trim(untilLocal));
  const body = {
    title: { en: a.title?.en ?? '', hi: a.title?.hi ?? '' },
    imageAssetId: a.imageAssetId,
    targeting: {
      customerTypes: [...(a.targeting?.customerTypes ?? [])],
      customerIds: [...(a.targeting?.customerIds ?? [])],
      pinCodeIds: [...(a.targeting?.pinCodeIds ?? [])],
    },
    endsAt: until ?? trim(untilLocal),
    cta: { label: { en: a.cta?.label?.en ?? '', hi: a.cta?.label?.hi ?? '' }, destinationType: a.cta?.destinationType },
  };
  if (a.description?.en || a.description?.hi) body.description = { en: a.description.en ?? '', hi: a.description.hi ?? '' };
  if (a.startsAt) body.startsAt = a.startsAt;
  if (a.cta?.destinationId) body.cta.destinationId = a.cta.destinationId;
  return body;
}

const FIELDS = {
  title: 'titleEn',
  description: 'descEn',
  imageAssetId: 'imageAssetId',
  targeting: 'targeting',
  'targeting.customerTypes': 'customerTypes',
  'targeting.customerIds': 'customerIds',
  'targeting.pinCodeIds': 'pinCodeIds',
  startsAt: 'from',
  endsAt: 'until',
  cta: 'ctaEn',
  'cta.label': 'ctaEn',
  'cta.destinationType': 'destType',
  'cta.destinationId': 'destId',
};

/** A path from the API ("targeting.customerIds[2]", "cta.destinationId") -> the name of the box it belongs to. */
export const adField = (path) => FIELDS[String(path ?? '').replace(/\[\d+\]$/, '')] ?? 'form';

/** The API's refusals ([{ path, message }]) as form problems. */
export const adServerProblems = (errors) => (errors ?? []).map((e) => ({ field: adField(e.path), reason: e.message }));

/** The typed form -> a request body, or the problems found ({ field, reason }). */
export function checkAdForm(form) {
  const problems = [];
  const add = (field, reason) => problems.push({ field, reason });
  const body = {};

  const title = bilingual(form.titleEn, form.titleHi);
  if (title.en === '') add('titleEn', 'AD_BOTH_LANGUAGES');
  if (title.hi === '') add('titleHi', 'AD_BOTH_LANGUAGES');
  if (title.en.length > 200) add('titleEn', 'NAME_TOO_LONG');
  if (title.hi.length > 200) add('titleHi', 'NAME_TOO_LONG');
  body.title = title;

  const desc = bilingual(form.descEn, form.descHi);
  if (desc.en !== '' || desc.hi !== '') {
    if (desc.en === '') add('descEn', 'AD_BOTH_LANGUAGES');
    if (desc.hi === '') add('descHi', 'AD_BOTH_LANGUAGES');
    if (desc.en.length > 5000) add('descEn', 'AD_TEXT_TOO_LONG');
    if (desc.hi.length > 5000) add('descHi', 'AD_TEXT_TOO_LONG');
    body.description = desc;
  }

  if (!HEX_ID.test(trim(form.imageAssetId))) add('imageAssetId', 'IMAGE_REQUIRED');
  else body.imageAssetId = trim(form.imageAssetId);

  for (const [list, field] of [
    [form.pinCodeIds, 'pinCodeIds'],
    [form.customerIds, 'customerIds'],
  ]) {
    if (list.some((id) => !HEX_ID.test(id))) add(field, 'ID_NOT_VALID');
    if (list.length > MAX_TARGETS) add(field, 'LIST_TOO_LONG');
  }
  body.targeting = {
    customerTypes: CUSTOMER_TYPES.filter((c) => form.customerTypes.includes(c)),
    customerIds: [...form.customerIds],
    pinCodeIds: [...form.pinCodeIds],
  };

  const dates = {};
  for (const [box, field] of [
    ['from', 'startsAt'],
    ['until', 'endsAt'],
  ]) {
    const raw = trim(form[box]);
    if (raw === '') continue;
    const iso = scheduleIso(raw);
    if (!iso) add(box, 'DATE_NOT_VALID');
    else {
      dates[box] = iso;
      body[field] = iso;
    }
  }
  if (dates.from && dates.until && new Date(dates.until) <= new Date(dates.from)) add('until', 'END_BEFORE_START');

  const label = bilingual(form.ctaEn, form.ctaHi);
  if (label.en === '') add('ctaEn', 'AD_BOTH_LANGUAGES');
  if (label.hi === '') add('ctaHi', 'AD_BOTH_LANGUAGES');
  if (label.en.length > 100) add('ctaEn', 'LABEL_TOO_LONG');
  if (label.hi.length > 100) add('ctaHi', 'LABEL_TOO_LONG');

  const kind = trim(form.destType);
  const dest = trim(form.destId);
  const cta = { label };
  if (!AD_DESTINATIONS.includes(kind)) add('destType', 'DESTINATION_TYPE_REQUIRED');
  else {
    cta.destinationType = kind;
    if (dest !== '') {
      if (kind === 'INTERNAL_PAGE' ? !PAGE_NAME.test(dest) : !HEX_ID.test(dest)) add('destId', 'DESTINATION_ID_NOT_VALID');
      else cta.destinationId = dest;
    }
  }
  body.cta = cta;

  return problems.length > 0 ? { ok: false, problems } : { ok: true, body };
}

/** True for an advert whose end time is the only thing that may change (published or paused). */
export const endOnly = (a) => ['SCHEDULED', 'ACTIVE', 'EXPIRED', 'PAUSED'].includes(a.status);
