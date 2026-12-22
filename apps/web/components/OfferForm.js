'use client';
// The offer (coupon) form of screen A11: name in both languages, code, discount, who it is for, the products, the time it runs, the
// limits and how it combines with other coupons. It only shows boxes and problems; the checks are in lib/coupon-form.js and the server
// repeats them. A draft may stay incomplete: publishing lists what is still missing.
import { COUPON_TYPES, CUSTOMER_TYPES, productsOnly, STACKING_POLICIES } from '../lib/coupon-form.js';
import { messages } from '../lib/i18n.js';
import { textIn } from './ProductsList.js';
import { Field, FormProblems, forField } from './CatalogueUi.js';
import TickList from './TickList.js';

export const OFFER_BOXES = [
  'nameEn',
  'nameHi',
  'code',
  'discountType',
  'value',
  'customerTypes',
  'districtIds',
  'pinCodeIds',
  'customerIds',
  'categoryIds',
  'productIds',
  'requiredProductIds',
  'freeQuantity',
  'from',
  'until',
  'usageLimit',
  'perCustomerLimit',
  'maxDiscount',
  'stackingPolicy',
];

/** `lookups`: { products, categories, districts, pins, customers, truncated, customersState }. `setField(name, value)` changes one box. */
export default function OfferForm({ lang, form, problems, setField, lookups }) {
  const t = messages[lang];
  const type = form.discountType;
  const percent = type === 'PERCENTAGE' || type === 'PRODUCT_SPECIFIC' || type === 'BUNDLE';
  const freeItem = type === 'FREE_ITEM';
  const productsHint =
    { PRODUCT_SPECIFIC: t.offf_products_needed, BUNDLE: t.offf_products_bundle, FREE_ITEM: t.offf_products_free }[type] ??
    t.offf_products_hint;
  const toggleType = (type) =>
    setField(
      'customerTypes',
      form.customerTypes.includes(type) ? form.customerTypes.filter((x) => x !== type) : [...form.customerTypes, type],
    );
  const productItems = lookups.products
    .filter((p) => p.status !== 'ARCHIVED' || form.productIds.includes(p.id) || form.requiredProductIds.includes(p.id))
    .map((p) => ({ id: p.id, label: textIn(p.name, lang), detail: p.sku }));
  const pinItems = lookups.pins.map((p) => ({ id: p.id, label: p.code, detail: '' }));
  const customerItems = lookups.customers.map((c) => ({
    id: c.id,
    label: c.fullName,
    detail: [c.businessName, c.email].filter(Boolean).join(' · '),
  }));
  return (
    <>
      <h2>{t.offf_s_what}</h2>
      <div className="form-grid form-grid--2">
        <Field id="off-name-en" label={t.offf_name_en} problems={forField(problems, 'nameEn')} t={t}>
          {(a) => <input {...a} type="text" maxLength={200} value={form.nameEn} onChange={(e) => setField('nameEn', e.target.value)} />}
        </Field>
        <Field id="off-name-hi" label={t.offf_name_hi} problems={forField(problems, 'nameHi')} t={t}>
          {(a) => (
            <input {...a} type="text" lang="hi" maxLength={200} value={form.nameHi} onChange={(e) => setField('nameHi', e.target.value)} />
          )}
        </Field>
        <Field id="off-code" label={t.offf_code} hint={t.offf_code_hint} problems={forField(problems, 'code')} t={t}>
          {(a) => (
            <input
              {...a}
              type="text"
              maxLength={30}
              autoCapitalize="characters"
              value={form.code}
              onChange={(e) => setField('code', e.target.value)}
            />
          )}
        </Field>
        <Field id="off-type" label={t.offf_type} hint={t.offf_type_hint} problems={forField(problems, 'discountType')} t={t}>
          {(a) => (
            <select {...a} value={form.discountType} onChange={(e) => setField('discountType', e.target.value)}>
              <option value="">{t.prc_f_choose}</option>
              {COUPON_TYPES.map((c) => (
                <option key={c} value={c}>
                  {t[`off_type_${c}`]}
                </option>
              ))}
            </select>
          )}
        </Field>
        {freeItem ? (
          <Field id="off-free" label={t.offf_free_qty} hint={t.offf_free_qty_hint} problems={forField(problems, 'freeQuantity')} t={t}>
            {(a) => (
              <input
                {...a}
                type="text"
                inputMode="numeric"
                value={form.freeQuantity}
                onChange={(e) => setField('freeQuantity', e.target.value)}
              />
            )}
          </Field>
        ) : (
          <Field
            id="off-value"
            label={form.discountType === 'FIXED_AMOUNT' ? t.offf_value_rupees : t.offf_value_percent}
            hint={
              percent ? t.offf_value_percent_hint : form.discountType === 'FIXED_AMOUNT' ? t.offf_value_rupees_hint : t.offf_value_pick_type
            }
            problems={forField(problems, 'value')}
            t={t}
          >
            {(a) => <input {...a} type="text" inputMode="decimal" value={form.value} onChange={(e) => setField('value', e.target.value)} />}
          </Field>
        )}
      </div>

      <h2>{t.offf_s_who}</h2>
      <p>{t.offf_who_help}</p>
      <fieldset aria-describedby={forField(problems, 'customerTypes').length > 0 ? 'off-types-err' : undefined}>
        <legend>{t.offf_types}</legend>
        {CUSTOMER_TYPES.map((type) => (
          <label key={type} className="check">
            <input type="checkbox" checked={form.customerTypes.includes(type)} onChange={() => toggleType(type)} />
            {t[`ctype_${type}`]}
          </label>
        ))}
        <label className="check">
          <input type="checkbox" checked={form.newUsersOnly} onChange={(e) => setField('newUsersOnly', e.target.checked)} />
          {t.offf_new_only}
        </label>
        <div id="off-types-err">
          {forField(problems, 'customerTypes').map((p) => (
            <p key={p.reason} role="alert" className="form-error">
              {t[`cf_r_${p.reason}`] ?? p.reason}
            </p>
          ))}
        </div>
      </fieldset>
      <TickList
        id="off-districts"
        legend={t.offf_districts}
        hint={t.offf_districts_hint}
        items={(lookups.districts ?? []).map((d) => ({ id: d.id, label: textIn(d.name, lang), detail: '' }))}
        selected={form.districtIds}
        onChange={(v) => setField('districtIds', v)}
        lang={lang}
        problems={forField(problems, 'districtIds')}
        loading={lookups.state === 'loading'}
        cut={lookups.truncated}
      />
      <TickList
        id="off-pins"
        legend={t.offf_pins}
        hint={t.offf_pins_hint}
        items={pinItems}
        selected={form.pinCodeIds}
        onChange={(v) => setField('pinCodeIds', v)}
        lang={lang}
        problems={forField(problems, 'pinCodeIds')}
        loading={lookups.state === 'loading'}
        cut={lookups.truncated}
      />
      <TickList
        id="off-customers"
        legend={t.offf_customers}
        hint={t.offf_customers_hint}
        items={customerItems}
        selected={form.customerIds}
        onChange={(v) => setField('customerIds', v)}
        lang={lang}
        problems={forField(problems, 'customerIds')}
        loading={lookups.state === 'loading'}
        cut={lookups.truncated}
      />
      {!productsOnly(type) && (
        <TickList
          id="off-categories"
          legend={t.offf_categories}
          hint={t.offf_categories_hint}
          items={(lookups.categories ?? [])
            .filter((c) => c.status !== 'ARCHIVED' || form.categoryIds.includes(c.id))
            .map((c) => ({ id: c.id, label: textIn(c.name, lang), detail: '' }))}
          selected={form.categoryIds}
          onChange={(v) => setField('categoryIds', v)}
          lang={lang}
          problems={forField(problems, 'categoryIds')}
          loading={lookups.state === 'loading'}
          cut={lookups.truncated}
        />
      )}
      <TickList
        id="off-products"
        legend={t.offf_products}
        hint={productsHint}
        items={productItems}
        selected={form.productIds}
        onChange={(v) => setField('productIds', v)}
        lang={lang}
        problems={forField(problems, 'productIds')}
        loading={lookups.state === 'loading'}
        cut={lookups.truncated}
      />

      {freeItem && (
        <TickList
          id="off-required"
          legend={t.offf_required}
          hint={t.offf_required_hint}
          items={productItems}
          selected={form.requiredProductIds}
          onChange={(v) => setField('requiredProductIds', v)}
          lang={lang}
          problems={forField(problems, 'requiredProductIds')}
          loading={lookups.state === 'loading'}
          cut={lookups.truncated}
        />
      )}

      <h2>{t.offf_s_when}</h2>
      <div className="form-grid form-grid--2">
        <Field id="off-from" label={t.offf_from} hint={t.prc_time_hint} problems={forField(problems, 'from')} t={t}>
          {(a) => <input {...a} type="datetime-local" value={form.from} onChange={(e) => setField('from', e.target.value)} />}
        </Field>
        <Field id="off-until" label={t.offf_until} hint={t.prc_time_hint} problems={forField(problems, 'until')} t={t}>
          {(a) => <input {...a} type="datetime-local" value={form.until} onChange={(e) => setField('until', e.target.value)} />}
        </Field>
      </div>

      <h2>{t.offf_s_limits}</h2>
      <div className="form-grid form-grid--2">
        <Field id="off-total" label={t.offf_total} hint={t.offf_total_hint} problems={forField(problems, 'usageLimit')} t={t}>
          {(a) => (
            <input
              {...a}
              type="text"
              inputMode="numeric"
              value={form.usageLimit}
              onChange={(e) => setField('usageLimit', e.target.value)}
            />
          )}
        </Field>
        <Field id="off-per" label={t.offf_per} hint={t.offf_per_hint} problems={forField(problems, 'perCustomerLimit')} t={t}>
          {(a) => (
            <input
              {...a}
              type="text"
              inputMode="numeric"
              value={form.perCustomerLimit}
              onChange={(e) => setField('perCustomerLimit', e.target.value)}
            />
          )}
        </Field>
        <Field id="off-cap" label={t.offf_cap} hint={t.offf_cap_hint} problems={forField(problems, 'maxDiscount')} t={t}>
          {(a) => (
            <input
              {...a}
              type="text"
              inputMode="decimal"
              value={form.maxDiscount}
              onChange={(e) => setField('maxDiscount', e.target.value)}
            />
          )}
        </Field>
        <Field id="off-stack" label={t.offf_stack} hint={t.offf_stack_hint} problems={forField(problems, 'stackingPolicy')} t={t}>
          {(a) => (
            <select {...a} value={form.stackingPolicy} onChange={(e) => setField('stackingPolicy', e.target.value)}>
              <option value="">{t.prc_f_choose}</option>
              {STACKING_POLICIES.map((s) => (
                <option key={s} value={s}>
                  {t[`off_stack_${s}`]}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
      <FormProblems t={t} problems={problems} boxes={OFFER_BOXES} />
    </>
  );
}
