'use client';
// The advertisement form of screen A12: the picture, the title and text in both languages, who sees it, when it runs and where the button
// leads. It only shows boxes and problems; the checks are in lib/ad-form.js and the server repeats them. The picture is uploaded the
// moment it is chosen (PictureUpload), so a banner can only be saved once it has one. Dates and destination may wait until publishing.
import { AD_DESTINATIONS, CUSTOMER_TYPES } from '../lib/ad-form.js';
import { messages } from '../lib/i18n.js';
import { textIn } from './ProductsList.js';
import { Field, FormProblems, forField } from './CatalogueUi.js';
import PictureUpload from './PictureUpload.js';
import TickList from './TickList.js';

export const AD_BOXES = [
  'imageAssetId',
  'titleEn',
  'titleHi',
  'descEn',
  'descHi',
  'customerTypes',
  'pinCodeIds',
  'customerIds',
  'from',
  'until',
  'ctaEn',
  'ctaHi',
  'destType',
  'destId',
];

/** `lookups`: { products, offers, pins, customers, truncated, state }. `setField(name, value)` changes one box. */
export default function AdForm({ lang, form, problems, setField, lookups }) {
  const t = messages[lang];
  const toggleType = (type) =>
    setField(
      'customerTypes',
      form.customerTypes.includes(type) ? form.customerTypes.filter((x) => x !== type) : [...form.customerTypes, type],
    );
  const loading = lookups.state === 'loading';
  const pinItems = lookups.pins.map((p) => ({ id: p.id, label: p.code, detail: '' }));
  const customerItems = lookups.customers.map((c) => ({
    id: c.id,
    label: c.fullName,
    detail: [c.businessName, c.email].filter(Boolean).join(' · '),
  }));
  const offerItems = lookups.offers.map((c) => ({ id: c.id, label: textIn(c.name, lang), detail: c.code ?? '' }));
  const productItems = lookups.products
    .filter((p) => p.status === 'PUBLISHED' || p.id === form.destId)
    .map((p) => ({ id: p.id, label: textIn(p.name, lang), detail: p.sku }));
  return (
    <>
      <h2>{t.adf_s_picture}</h2>
      <PictureUpload
        lang={lang}
        id="ad-picture"
        purpose="AD_BANNER"
        assetId={form.imageAssetId}
        onUploaded={(id) => setField('imageAssetId', id)}
        title={form.titleEn}
        invalid={forField(problems, 'imageAssetId').length > 0}
      />
      {forField(problems, 'imageAssetId').map((p) => (
        <p key={p.reason} role="alert" className="form-error">
          {t[`cf_r_${p.reason}`] ?? p.reason}
        </p>
      ))}

      <h2>{t.adf_s_text}</h2>
      <div className="form-grid form-grid--2">
        <Field id="ad-title-en" label={t.adf_title_en} problems={forField(problems, 'titleEn')} t={t}>
          {(a) => <input {...a} type="text" maxLength={200} value={form.titleEn} onChange={(e) => setField('titleEn', e.target.value)} />}
        </Field>
        <Field id="ad-title-hi" label={t.adf_title_hi} problems={forField(problems, 'titleHi')} t={t}>
          {(a) => (
            <input
              {...a}
              type="text"
              lang="hi"
              maxLength={200}
              value={form.titleHi}
              onChange={(e) => setField('titleHi', e.target.value)}
            />
          )}
        </Field>
        <Field id="ad-desc-en" label={t.adf_desc_en} hint={t.adf_desc_hint} problems={forField(problems, 'descEn')} t={t}>
          {(a) => <textarea {...a} rows={3} maxLength={5000} value={form.descEn} onChange={(e) => setField('descEn', e.target.value)} />}
        </Field>
        <Field id="ad-desc-hi" label={t.adf_desc_hi} hint={t.adf_desc_hint} problems={forField(problems, 'descHi')} t={t}>
          {(a) => (
            <textarea {...a} rows={3} lang="hi" maxLength={5000} value={form.descHi} onChange={(e) => setField('descHi', e.target.value)} />
          )}
        </Field>
      </div>

      <h2>{t.adf_s_who}</h2>
      <p>{t.adf_who_help}</p>
      <fieldset aria-describedby={forField(problems, 'customerTypes').length > 0 ? 'ad-types-err' : undefined}>
        <legend>{t.offf_types}</legend>
        {CUSTOMER_TYPES.map((type) => (
          <label key={type} className="check">
            <input type="checkbox" checked={form.customerTypes.includes(type)} onChange={() => toggleType(type)} />
            {t[`ctype_${type}`]}
          </label>
        ))}
        <div id="ad-types-err">
          {forField(problems, 'customerTypes').map((p) => (
            <p key={p.reason} role="alert" className="form-error">
              {t[`cf_r_${p.reason}`] ?? p.reason}
            </p>
          ))}
        </div>
      </fieldset>
      <TickList
        id="ad-pins"
        legend={t.offf_pins}
        hint={t.offf_pins_hint}
        items={pinItems}
        selected={form.pinCodeIds}
        onChange={(v) => setField('pinCodeIds', v)}
        lang={lang}
        problems={forField(problems, 'pinCodeIds')}
        loading={loading}
        cut={lookups.truncated}
      />
      <TickList
        id="ad-customers"
        legend={t.offf_customers}
        hint={t.offf_customers_hint}
        items={customerItems}
        selected={form.customerIds}
        onChange={(v) => setField('customerIds', v)}
        lang={lang}
        problems={forField(problems, 'customerIds')}
        loading={loading}
        cut={lookups.truncated}
      />

      <h2>{t.adf_s_when}</h2>
      <div className="form-grid form-grid--2">
        <Field id="ad-from" label={t.adf_from} hint={t.prc_time_hint} problems={forField(problems, 'from')} t={t}>
          {(a) => <input {...a} type="datetime-local" value={form.from} onChange={(e) => setField('from', e.target.value)} />}
        </Field>
        <Field id="ad-until" label={t.adf_until} hint={t.prc_time_hint} problems={forField(problems, 'until')} t={t}>
          {(a) => <input {...a} type="datetime-local" value={form.until} onChange={(e) => setField('until', e.target.value)} />}
        </Field>
      </div>

      <h2>{t.adf_s_button}</h2>
      <div className="form-grid form-grid--2">
        <Field id="ad-cta-en" label={t.adf_cta_en} problems={forField(problems, 'ctaEn')} t={t}>
          {(a) => <input {...a} type="text" maxLength={100} value={form.ctaEn} onChange={(e) => setField('ctaEn', e.target.value)} />}
        </Field>
        <Field id="ad-cta-hi" label={t.adf_cta_hi} problems={forField(problems, 'ctaHi')} t={t}>
          {(a) => (
            <input {...a} type="text" lang="hi" maxLength={100} value={form.ctaHi} onChange={(e) => setField('ctaHi', e.target.value)} />
          )}
        </Field>
        <Field id="ad-dest-type" label={t.adf_dest_type} problems={forField(problems, 'destType')} t={t}>
          {(a) => (
            <select
              {...a}
              value={form.destType}
              onChange={(e) => {
                setField('destType', e.target.value);
                setField('destId', '');
              }}
            >
              <option value="">{t.prc_f_choose}</option>
              {AD_DESTINATIONS.map((d) => (
                <option key={d} value={d}>
                  {t[`ad_dest_${d}`]}
                </option>
              ))}
            </select>
          )}
        </Field>
        {form.destType === 'INTERNAL_PAGE' && (
          <Field id="ad-dest-page" label={t.adf_dest_page} hint={t.adf_dest_page_hint} problems={forField(problems, 'destId')} t={t}>
            {(a) => (
              <input
                {...a}
                type="text"
                maxLength={100}
                autoCapitalize="none"
                spellCheck={false}
                value={form.destId}
                onChange={(e) => setField('destId', e.target.value)}
              />
            )}
          </Field>
        )}
      </div>
      {form.destType === 'OFFER' && (
        <TickList
          id="ad-dest-offer"
          legend={t.adf_dest_offer}
          hint={t.adf_dest_offer_hint}
          items={offerItems}
          selected={form.destId ? [form.destId] : []}
          onChange={(v) => setField('destId', v[0] ?? '')}
          single
          lang={lang}
          problems={forField(problems, 'destId')}
          loading={loading}
          cut={lookups.truncated}
        />
      )}
      {form.destType === 'PRODUCT' && (
        <TickList
          id="ad-dest-product"
          legend={t.adf_dest_product}
          hint={t.adf_dest_product_hint}
          items={productItems}
          selected={form.destId ? [form.destId] : []}
          onChange={(v) => setField('destId', v[0] ?? '')}
          single
          lang={lang}
          problems={forField(problems, 'destId')}
          loading={loading}
          cut={lookups.truncated}
        />
      )}
      <FormProblems t={t} problems={problems} boxes={AD_BOXES} />
    </>
  );
}
