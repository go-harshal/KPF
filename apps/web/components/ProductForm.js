'use client';
// Create or edit a product (screen A09), and its variants.
//  - A new product is a DRAFT. Nothing here assumes a value: the tax code and the GST rate stay empty until the owner supplies them,
//    and the checks are the same functions the API runs.
//  - Editing sends the whole product back (the API replaces it), so what was read is what is sent unless the person changes it.
//  - A product is sold only in the PIN codes ticked here; without one it cannot be published.
//  - Variants are saved in their own section: new codes are added, existing ones updated, none removed (switch off instead).
// Every save carries the version read with the page (If-Match, or expectedVersion for variants); a change by someone else gives "changed".
// On a published product a save does not go live: it waits for Publish, and the boxes show what is waiting (D-0275).
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { adPictureUrl } from '../lib/ad-display.js';
import { apiGet, apiGetAll, apiSend, query } from '../lib/api-client.js';
import {
  checkProductForm,
  checkVariantRows,
  CUSTOMER_TYPES,
  emptyProduct,
  emptyVariant,
  productToForm,
  serverProblems,
  variantsToRows,
} from '../lib/catalogue-form.js';
import { asEdited } from '../lib/catalogue-changes.js';
import { messages } from '../lib/i18n.js';
import { Field, FormProblems, failureText, forField, reasonText } from './CatalogueUi.js';
import PictureUpload from './PictureUpload.js';
import { textIn } from './ProductsList.js';

const BOXES = ['sku', 'name', 'description', 'storage', 'quality', 'categoryId', 'unitId', 'visibility', 'types', 'taxCode', 'gst'];

export default function ProductForm({ lang, id = null, created = false, canTax = false }) {
  const t = messages[lang];
  const router = useRouter();
  const isNew = id === null;
  const [state, setState] = useState('loading'); // loading | ready | denied | missing | failed
  const [categories, setCategories] = useState([]);
  const [units, setUnits] = useState([]);
  const [places, setPlaces] = useState([]); // the switched-on PIN codes
  const [product, setProduct] = useState(null); // as read (edit)
  const [etag, setEtag] = useState(null);
  const [form, setForm] = useState(emptyProduct());
  const [problems, setProblems] = useState([]);
  const [message, setMessage] = useState(created ? { good: true, text: t.prdf_created } : null);
  const [blocked, setBlocked] = useState([]); // reasons a published product could not be saved
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState([]);
  const [vProblems, setVProblems] = useState([]);
  const [vMessage, setVMessage] = useState(null);
  const [vBusy, setVBusy] = useState(false);
  const note = useRef(null);
  const vNote = useRef(null);

  const load = useCallback(async () => {
    const [c, u, p, pinPlaces] = await Promise.all([
      apiGet(`/admin/catalogue/categories${query({ limit: 100 })}`),
      apiGet(`/admin/catalogue/units${query({ limit: 100 })}`),
      isNew ? Promise.resolve(null) : apiGet(`/admin/catalogue/products/${encodeURIComponent(id)}`),
      apiGetAll('/admin/geo/nodes', { level: 'PIN_CODE', status: 'ACTIVE' }),
    ]);
    const bad = [c, u, p].find((x) => x && !x.ok);
    if (bad) {
      setState(bad.status === 403 ? 'denied' : bad.status === 404 ? 'missing' : 'failed');
      return;
    }
    setCategories(c.page?.items ?? []);
    setUnits(u.page?.items ?? []);
    setPlaces(pinPlaces ?? []);
    if (p) {
      setProduct(p.data);
      setEtag(p.etag);
      // The boxes start from the changes that are waiting, if there are any: that is what the next save builds on.
      setForm(productToForm(asEdited(p.data)));
      setRows(variantsToRows(asEdited(p.data).variants));
    }
    setState('ready');
  }, [id, isNew]);

  useEffect(() => {
    // Loading starts the page's data; the state it sets is that data.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);
  useEffect(() => {
    if (message) note.current?.focus();
  }, [message]);
  useEffect(() => {
    if (vMessage) vNote.current?.focus();
  }, [vMessage]);

  const setField = (name, value) => {
    setForm((f) => ({ ...f, [name]: value }));
    setProblems([]);
    setBlocked([]);
  };
  const toggleType = (type) => setField('types', form.types.includes(type) ? form.types.filter((x) => x !== type) : [...form.types, type]);

  async function save(e) {
    e.preventDefault();
    const checked = checkProductForm(form);
    if (!checked.ok) {
      setProblems(checked.problems);
      setMessage(null);
      return;
    }
    setBusy(true);
    setMessage(null);
    setBlocked([]);
    const res = isNew
      ? await apiSend('POST', '/admin/catalogue/products', checked.body)
      : await apiSend('PATCH', `/admin/catalogue/products/${encodeURIComponent(id)}`, checked.body, { ifMatch: etag });
    setBusy(false);
    if (res.ok) {
      if (isNew) {
        router.push(`/portal/products/${encodeURIComponent(res.data.id)}/edit?created=1`);
        return;
      }
      setProduct(res.data);
      setEtag(res.etag);
      setForm(productToForm(asEdited(res.data)));
      setRows(variantsToRows(asEdited(res.data).variants));
      setMessage({ good: true, text: res.data.pendingChanges ? t.prdf_savedWaiting : t.prdf_saved });
    } else if (res.status === 409 && res.code === 'PUBLISH_BLOCKED') {
      setBlocked(res.errors.map((x) => x.message));
      setMessage({ good: false, text: failureText(t, res) });
    } else if (res.status === 422 && res.errors?.length > 0) setProblems(serverProblems(res.errors));
    else setMessage({ good: false, text: failureText(t, res), stale: res.status === 412 || res.status === 428 });
  }

  async function saveVariants(e) {
    e.preventDefault();
    const checked = checkVariantRows(rows);
    if (!checked.ok) {
      setVProblems(checked.problems);
      return;
    }
    setVBusy(true);
    setVMessage(null);
    const res = await apiSend('POST', `/admin/catalogue/products/${encodeURIComponent(id)}/variants`, {
      variants: checked.body,
      expectedVersion: product.version,
    });
    setVBusy(false);
    if (res.ok) {
      setProduct(res.data);
      setEtag(res.etag);
      setRows(variantsToRows(asEdited(res.data).variants));
      setVMessage({ good: true, text: res.data.pendingChanges ? t.prdf_savedWaiting : t.prdf_v_saved });
    } else if (res.status === 422 && res.errors?.length > 0)
      setVProblems(serverProblems(res.errors).map((p) => ({ ...p, field: 'variants' })));
    else setVMessage({ good: false, text: failureText(t, res), stale: res.status === 412 || res.status === 428 });
  }

  const setRow = (i, patch) => {
    setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));
    setVProblems([]);
  };

  if (state === 'loading') return <p role="status">{t.prdf_loading}</p>;
  if (state !== 'ready')
    return (
      <section>
        <p>
          <Link href="/portal/products">{t.prdf_back}</Link>
        </p>
        <p role="alert" className="form-error">
          {state === 'denied' ? t.cf_no_access : state === 'missing' ? t.prdf_missing : t.cf_load_failed}
        </p>
      </section>
    );

  const catOptions = categories.filter((c) => c.status !== 'INACTIVE' || c.id === form.categoryId);
  const unitOptions = units.filter((u) => u.isActive || u.id === form.unitId);
  // Codes already on the product that are switched off now are listed too, so they can be unticked (the API refuses to keep them).
  const offIds = form.pinCodeIds.filter((x) => !places.some((n) => n.id === x));
  const togglePin = (pinId) =>
    setField('pinCodeIds', form.pinCodeIds.includes(pinId) ? form.pinCodeIds.filter((x) => x !== pinId) : [...form.pinCodeIds, pinId]);

  return (
    <section aria-labelledby="prdf-h">
      <p>
        <Link href={isNew ? '/portal/products' : `/portal/products/${encodeURIComponent(id)}`}>
          {isNew ? t.prdf_back : t.prdf_back_detail}
        </Link>
      </p>
      <h1 id="prdf-h">{isNew ? t.prdf_new_title : `${t.prdf_edit_title}: ${textIn(product.name, lang)}`}</h1>
      <p>{isNew ? t.prdf_intro_new : t.prdf_intro_edit}</p>
      {!isNew && product.status === 'PUBLISHED' && (
        <p role="status" className="hint">
          {t.cv_editNote}
          {product.scheduledPublishAt ? ` ${t.cv_editDropsTime}` : ''}
        </p>
      )}
      <div ref={note} tabIndex={-1} role={message?.good ? 'status' : 'alert'} hidden={!message}>
        {message && <p className={message.good ? '' : 'form-error'}>{message.text}</p>}
        {blocked.length > 0 && (
          <ul>
            {blocked.map((m) => (
              <li key={m}>{t[`prdd_problem_${m}`] ?? reasonText(t, m)}</li>
            ))}
          </ul>
        )}
        {message?.stale && (
          <button type="button" className="button--secondary" onClick={() => load()}>
            {t.cf_reload}
          </button>
        )}
      </div>

      <form method="post" className="panel" onSubmit={save} noValidate>
        <h2>{t.prdf_s_basics}</h2>
        <div className="form-grid form-grid--2">
          <Field id="prd-sku" label={t.prdf_sku} hint={isNew ? t.prdf_sku_hint : undefined} problems={forField(problems, 'sku')} t={t}>
            {(a) => (
              <input
                {...a}
                type="text"
                maxLength={64}
                value={form.sku}
                disabled={!isNew}
                onChange={(e) => setField('sku', e.target.value)}
              />
            )}
          </Field>
          <Field id="prd-visibility" label={t.prdf_visibility} problems={forField(problems, 'visibility')} t={t}>
            {(a) => (
              <select {...a} value={form.visibility} onChange={(e) => setField('visibility', e.target.value)}>
                <option value="VISIBLE">{t.prdf_vis_VISIBLE}</option>
                <option value="HIDDEN">{t.prdf_vis_HIDDEN}</option>
              </select>
            )}
          </Field>
          <label className="check">
            <input type="checkbox" checked={form.orderable !== false} onChange={(e) => setField('orderable', e.target.checked)} />{' '}
            {t.prdf_orderable}
          </label>
          <p className="hint">{t.prdf_orderableHint}</p>
          <Field id="prd-category" label={t.prdf_category} problems={forField(problems, 'categoryId')} t={t}>
            {(a) => (
              <select {...a} value={form.categoryId} onChange={(e) => setField('categoryId', e.target.value)}>
                <option value="">{t.prdf_category_choose}</option>
                {catOptions.map((c) => (
                  <option key={c.id} value={c.id}>
                    {textIn(c.name, lang)}
                    {c.status === 'DRAFT' ? ` (${t.prdf_category_draft})` : ''}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field id="prd-unit" label={t.prdf_unit} problems={forField(problems, 'unitId')} t={t}>
            {(a) => (
              <select {...a} value={form.unitId} onChange={(e) => setField('unitId', e.target.value)}>
                <option value="">{t.prdf_unit_choose}</option>
                {unitOptions.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.code} · {textIn(u.name, lang)}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>
        {categories.length === 0 && <p>{t.prdf_no_categories}</p>}
        {units.length === 0 && <p>{t.prdf_no_units}</p>}

        <h2>{t.prdf_s_texts}</h2>
        <p>{t.prdf_pair_note}</p>
        <div className="form-grid form-grid--2">
          <Field id="prd-name-en" label={t.prdf_name_en} problems={forField(problems, 'name')} t={t}>
            {(a) => <input {...a} type="text" maxLength={200} value={form.nameEn} onChange={(e) => setField('nameEn', e.target.value)} />}
          </Field>
          <div className="field">
            <label htmlFor="prd-name-hi">{t.prdf_name_hi}</label>
            <input
              id="prd-name-hi"
              type="text"
              lang="hi"
              maxLength={200}
              value={form.nameHi}
              onChange={(e) => setField('nameHi', e.target.value)}
            />
          </div>
          <Field id="prd-desc-en" label={t.prdf_desc_en} problems={forField(problems, 'description')} t={t}>
            {(a) => <textarea {...a} rows={4} maxLength={5000} value={form.descEn} onChange={(e) => setField('descEn', e.target.value)} />}
          </Field>
          <div className="field">
            <label htmlFor="prd-desc-hi">{t.prdf_desc_hi}</label>
            <textarea
              id="prd-desc-hi"
              lang="hi"
              rows={4}
              maxLength={5000}
              value={form.descHi}
              onChange={(e) => setField('descHi', e.target.value)}
            />
          </div>
          <Field id="prd-storage-en" label={t.prdf_storage_en} problems={forField(problems, 'storage')} t={t}>
            {(a) => (
              <textarea {...a} rows={3} maxLength={5000} value={form.storageEn} onChange={(e) => setField('storageEn', e.target.value)} />
            )}
          </Field>
          <div className="field">
            <label htmlFor="prd-storage-hi">{t.prdf_storage_hi}</label>
            <textarea
              id="prd-storage-hi"
              lang="hi"
              rows={3}
              maxLength={5000}
              value={form.storageHi}
              onChange={(e) => setField('storageHi', e.target.value)}
            />
          </div>
          <Field id="prd-quality-en" label={t.prdf_quality_en} problems={forField(problems, 'quality')} t={t}>
            {(a) => (
              <textarea {...a} rows={3} maxLength={5000} value={form.qualityEn} onChange={(e) => setField('qualityEn', e.target.value)} />
            )}
          </Field>
          <div className="field">
            <label htmlFor="prd-quality-hi">{t.prdf_quality_hi}</label>
            <textarea
              id="prd-quality-hi"
              lang="hi"
              rows={3}
              maxLength={5000}
              value={form.qualityHi}
              onChange={(e) => setField('qualityHi', e.target.value)}
            />
          </div>
        </div>

        <h2>{t.prdf_s_selling}</h2>
        <fieldset aria-describedby={problems.some((p) => p.field === 'types') ? 'prd-types-err' : undefined}>
          <legend>{t.prdf_types}</legend>
          {CUSTOMER_TYPES.map((type) => (
            <label key={type} className="check">
              <input type="checkbox" checked={form.types.includes(type)} onChange={() => toggleType(type)} />
              {t[`ctype_${type}`]}
            </label>
          ))}
          <div id="prd-types-err">
            {forField(problems, 'types').map((p) => (
              <p key={p.reason} role="alert" className="form-error">
                {reasonText(t, p.reason)}
              </p>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend>{t.prdf_pins}</legend>
          <p className="hint">{t.prdf_pins_hint}</p>
          {places.length === 0 && <p>{t.prdf_pins_none}</p>}
          {places.length > 1 && (
            <p>
              <button
                type="button"
                className="button--secondary"
                onClick={() =>
                  setField(
                    'pinCodeIds',
                    places.map((n) => n.id),
                  )
                }
              >
                {t.prdf_pins_all}
              </button>
            </p>
          )}
          {places.map((n) => (
            <label key={n.id} className="check">
              <input type="checkbox" checked={form.pinCodeIds.includes(n.id)} onChange={() => togglePin(n.id)} />
              {n.code} {textIn(n.name, lang)}
            </label>
          ))}
          {offIds.map((pinId, i) => (
            <label key={pinId} className="check">
              <input type="checkbox" checked onChange={() => togglePin(pinId)} />
              {t.prdf_pins_off} {i + 1}
            </label>
          ))}
        </fieldset>

        <h2>{t.prdf_s_pictures}</h2>
        {form.imageAssetIds.map((assetId, i) => (
          <div key={assetId} className="field">
            {/* served by the API through the portal; not a build-time image */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="banner-preview" src={adPictureUrl(assetId)} alt={`${t.prdf_picture} ${i + 1}`} />
            <button
              type="button"
              className="button--secondary"
              onClick={() =>
                setField(
                  'imageAssetIds',
                  form.imageAssetIds.filter((x) => x !== assetId),
                )
              }
            >
              {t.prdf_picture_remove} {i + 1}
            </button>
          </div>
        ))}
        <PictureUpload
          lang={lang}
          id="prd-picture"
          purpose="PRODUCT_IMAGE"
          assetId=""
          onUploaded={(assetId) => setForm((f) => ({ ...f, imageAssetIds: [...f.imageAssetIds, assetId] }))}
        />
        <p className="hint">{t.prdf_picture_save}</p>

        <h2>{t.prdf_s_tax}</h2>
        {!canTax && <p className="table-note">{t.prdf_tax_super}</p>}
        <div className="form-grid form-grid--2">
          <Field id="prd-tax" label={t.prdf_tax_code} hint={t.prdf_tax_code_hint} problems={forField(problems, 'taxCode')} t={t}>
            {(a) => (
              <input
                {...a}
                type="text"
                inputMode="numeric"
                maxLength={8}
                value={form.taxCode}
                readOnly={!canTax}
                onChange={(e) => setField('taxCode', e.target.value)}
              />
            )}
          </Field>
          <Field id="prd-gst" label={t.prdf_gst} hint={t.prdf_gst_hint} problems={forField(problems, 'gst')} t={t}>
            {(a) => (
              <input
                {...a}
                type="text"
                inputMode="decimal"
                maxLength={6}
                value={form.gst}
                readOnly={!canTax}
                onChange={(e) => setField('gst', e.target.value)}
              />
            )}
          </Field>
        </div>
        <FormProblems t={t} problems={problems} boxes={BOXES} />
        <div className="actions">
          <button type="submit" disabled={busy} aria-disabled={busy}>
            {busy ? t.cf_saving : isNew ? t.prdf_create : t.prdf_save}
          </button>
        </div>
      </form>

      {!isNew && (
        <form method="post" className="panel" onSubmit={saveVariants} noValidate>
          <h2>{t.prdf_v_title}</h2>
          <p>{t.prdf_v_intro}</p>
          <div ref={vNote} tabIndex={-1} role={vMessage?.good ? 'status' : 'alert'} hidden={!vMessage}>
            {vMessage && <p className={vMessage.good ? '' : 'form-error'}>{vMessage.text}</p>}
            {vMessage?.stale && (
              <button type="button" className="button--secondary" onClick={() => load()}>
                {t.cf_reload}
              </button>
            )}
          </div>
          {rows.length === 0 && <p>{t.prdf_v_none}</p>}
          {rows.map((r, i) => {
            const own = vProblems.filter((p) => p.row === i);
            const n = i + 1;
            return (
              <fieldset key={r.existing ? `e-${r.code}` : `n-${i}`}>
                <legend>{t.prdf_v_row.replace('{n}', String(n))}</legend>
                <div className="form-grid form-grid--2">
                  <div className="field">
                    <label htmlFor={`var-code-${i}`}>{t.prdf_v_code}</label>
                    <input
                      id={`var-code-${i}`}
                      type="text"
                      maxLength={30}
                      value={r.code}
                      disabled={r.existing}
                      aria-describedby={r.existing ? `var-code-${i}-hint` : undefined}
                      aria-invalid={own.length > 0 ? 'true' : undefined}
                      onChange={(e) => setRow(i, { code: e.target.value })}
                    />
                    <p id={`var-code-${i}-hint`} className="hint">
                      {r.existing ? t.prdf_v_existing : t.prdf_v_code_hint}
                    </p>
                  </div>
                  <label className="check">
                    <input type="checkbox" checked={r.active} onChange={(e) => setRow(i, { active: e.target.checked })} />
                    {t.prdf_v_active}
                  </label>
                  <div className="field">
                    <label htmlFor={`var-en-${i}`}>{t.prdf_v_name_en}</label>
                    <input
                      id={`var-en-${i}`}
                      type="text"
                      maxLength={200}
                      value={r.nameEn}
                      onChange={(e) => setRow(i, { nameEn: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor={`var-hi-${i}`}>{t.prdf_v_name_hi}</label>
                    <input
                      id={`var-hi-${i}`}
                      type="text"
                      lang="hi"
                      maxLength={200}
                      value={r.nameHi}
                      onChange={(e) => setRow(i, { nameHi: e.target.value })}
                    />
                  </div>
                </div>
                <div className="field">
                  <label htmlFor={`var-details-${i}`}>{t.prdd_attributes}</label>
                  <textarea
                    id={`var-details-${i}`}
                    rows={3}
                    maxLength={1500}
                    value={r.details}
                    aria-describedby={`var-details-${i}-hint`}
                    onChange={(e) => setRow(i, { details: e.target.value })}
                  />
                  <p id={`var-details-${i}-hint`} className="hint">
                    {t.prdf_v_details_hint}
                  </p>
                </div>
                <div className="field">
                  <label htmlFor={`var-details-hi-${i}`}>{t.prdf_v_details_hi}</label>
                  <textarea
                    id={`var-details-hi-${i}`}
                    lang="hi"
                    rows={3}
                    maxLength={1500}
                    value={r.detailsHi}
                    aria-describedby={`var-details-hi-${i}-hint`}
                    onChange={(e) => setRow(i, { detailsHi: e.target.value })}
                  />
                  <p id={`var-details-hi-${i}-hint`} className="hint">
                    {t.prdf_v_details_hi_hint}
                  </p>
                </div>
                {own.map((p) => (
                  <p key={p.reason} role="alert" className="form-error">
                    {t.prdf_v_problem_row.replace('{n}', String(n))} {reasonText(t, p.reason)}
                  </p>
                ))}
                {!r.existing && (
                  <button type="button" className="button--secondary" onClick={() => setRows((x) => x.filter((_, j) => j !== i))}>
                    {t.prdf_v_remove}
                  </button>
                )}
              </fieldset>
            );
          })}
          {vProblems
            .filter((p) => p.row === null || p.row === undefined)
            .map((p) => (
              <p key={p.reason} role="alert" className="form-error">
                {reasonText(t, p.reason)}
              </p>
            ))}
          <div className="actions">
            <button
              type="button"
              className="button--secondary"
              onClick={() => {
                setRows((x) => [...x, emptyVariant()]);
                setVProblems([]);
              }}
            >
              {t.prdf_v_add}
            </button>
            <button type="submit" disabled={vBusy} aria-disabled={vBusy}>
              {vBusy ? t.cf_saving : t.prdf_v_save}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
