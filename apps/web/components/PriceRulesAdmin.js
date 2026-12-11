'use client';
// Price rules (screen A10): the list with filters, create, edit, change the end time of a published rule, and publish.
// A rule names one product (maybe one variant), one customer type, one PIN code and maybe one pricing class, and carries one price or
// price bands, all in whole rupees-and-paise and GST included. Nothing is filled in for the person: the price, the times and the
// choices are typed or picked. The server checks that the product really serves that PIN code and customer type.
// A new rule is a DRAFT. Publishing needs a fresh authenticator code (step-up) and cannot be undone: afterwards only the end time
// can change. Every change carries the version read with the list (If-Match).
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, apiSend, query } from '../lib/api-client.js';
import { bpsToPercent, quoted } from '../lib/catalogue-form.js';
import { fill } from '../lib/format.js';
import { messages } from '../lib/i18n.js';
import { rateText, windowText } from '../lib/price-display.js';
import { CUSTOMER_TYPES, MAX_SLABS, checkRuleForm, emptyRule, emptySlab, ruleServerProblems, ruleToForm } from '../lib/price-form.js';
import { Field, FormProblems, failureText, forField } from './CatalogueUi.js';
import { PricingNav } from './PricingUi.js';
import { textIn } from './ProductsList.js';
import useStepUp from './use-step-up.js';

const PAGE = 25;
const LOOKUP_PAGE = 100;
const LOOKUP_PAGES = 5;
const BOXES = ['productId', 'variantId', 'customerType', 'pinCodeId', 'pricingClassId', 'unitCode', 'price', 'slabs', 'from', 'to'];

/** Every page of a short list (up to LOOKUP_PAGES pages), for a drop-down. `truncated` says there was more. */
async function loadAll(path, params) {
  let cursor;
  const items = [];
  for (let i = 0; i < LOOKUP_PAGES; i++) {
    const res = await apiGet(`${path}${query({ ...params, limit: LOOKUP_PAGE, cursor })}`);
    if (!res.ok) return { ok: false, items, truncated: false };
    items.push(...(res.page?.items ?? []));
    cursor = res.page?.nextCursor;
    if (!cursor) return { ok: true, items, truncated: false };
  }
  return { ok: true, items, truncated: true };
}

export default function PriceRulesAdmin({ lang, canCreate = false, canWrite = false, canDecide = false }) {
  const t = messages[lang];
  const [lookups, setLookups] = useState({ products: [], pins: [], classes: [], truncated: false });
  const [filters, setFilters] = useState({ productId: '', customerType: '', pinCodeId: '', pricingClassId: '' });
  const [rows, setRows] = useState([]);
  const [next, setNext] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | denied | badFilter | failed
  const [editing, setEditing] = useState(null); // { id|null, version, endOnly, form, product, productState }
  const [problems, setProblems] = useState([]);
  const [publishing, setPublishing] = useState(null); // { row, note }
  const [blocked, setBlocked] = useState([]);
  const [message, setMessage] = useState(null); // { good, text, stale }
  const [busy, setBusy] = useState(false);
  const latest = useRef(0);
  const note = useRef(null);
  const panel = useRef(null);
  const { guard, panel: stepUp } = useStepUp(lang);

  useEffect(() => {
    let live = true;
    (async () => {
      const [products, pins, classes] = await Promise.all([
        loadAll('/admin/catalogue/products', {}),
        loadAll('/admin/geo/nodes', { level: 'PIN_CODE' }),
        loadAll('/admin/pricing/classes', {}),
      ]);
      if (live)
        setLookups({
          products: products.items,
          pins: pins.items,
          classes: classes.items,
          truncated: products.truncated || pins.truncated || classes.truncated,
        });
    })();
    return () => {
      live = false;
    };
  }, []);

  const load = useCallback(
    async (cursor) => {
      const ticket = ++latest.current;
      const res = await apiGet(`/admin/pricing/rules${query({ ...filters, limit: PAGE, cursor })}`);
      if (ticket !== latest.current) return;
      if (!res.ok) {
        setState(res.status === 403 ? 'denied' : res.status === 422 ? 'badFilter' : 'failed');
        return;
      }
      const items = res.page?.items ?? [];
      setRows((prev) => (cursor ? [...prev, ...items] : items));
      setNext(res.page?.nextCursor ?? null);
      setState('ready');
    },
    [filters],
  );

  useEffect(() => {
    // Fetching when a filter changes is the point of this effect; the setters run after the answer arrives.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load(null);
  }, [load]);
  useEffect(() => {
    if (editing || publishing) panel.current?.focus();
  }, [editing, publishing]);
  useEffect(() => {
    if (message) note.current?.focus();
  }, [message]);

  const productOf = (id) => lookups.products.find((p) => p.id === id);
  const productName = (id) => {
    const p = productOf(id);
    return p ? textIn(p.name, lang) : id;
  };
  const pinOf = (id) => lookups.pins.find((p) => p.id === id);
  const pinName = (id) => pinOf(id)?.code ?? id;
  const classOf = (id) => lookups.classes.find((c) => c.id === id);

  const filter = (name) => (e) => {
    setState('loading');
    setRows([]);
    setNext(null);
    setFilters((f) => ({ ...f, [name]: e.target.value }));
  };

  // ------------------------------------------------------------ the form
  async function fetchProduct(productId) {
    const res = await apiGet(`/admin/catalogue/products/${encodeURIComponent(productId)}`);
    setEditing((e) => {
      if (!e || e.form.productId !== productId) return e; // the person picked another one meanwhile
      return res.ok
        ? { ...e, product: res.data, productState: 'ready', form: { ...e.form, unitCode: res.data.unitCode ?? '' } }
        : { ...e, product: null, productState: 'failed' };
    });
  }

  function openForm(row) {
    setMessage(null);
    setBlocked([]);
    setProblems([]);
    setPublishing(null);
    if (!row) {
      setEditing({ id: null, version: null, endOnly: false, form: emptyRule(), product: null, productState: 'idle' });
      return;
    }
    const endOnly = row.status !== 'DRAFT';
    setEditing({
      id: row.id,
      version: row.version,
      endOnly,
      form: ruleToForm(row),
      product: null,
      productState: endOnly ? 'idle' : 'loading',
    });
    if (!endOnly) fetchProduct(row.productId);
  }
  const setField = (name, value) => {
    setEditing((e) => ({ ...e, form: { ...e.form, [name]: value } }));
    setProblems([]);
  };
  function chooseProduct(productId) {
    setProblems([]);
    setEditing((e) => ({
      ...e,
      product: null,
      productState: productId ? 'loading' : 'idle',
      form: { ...e.form, productId, variantId: '', customerType: '', pinCodeId: '', unitCode: '' },
    }));
    if (productId) fetchProduct(productId);
  }
  const setSlab = (i, name, value) => {
    setEditing((e) => ({ ...e, form: { ...e.form, slabs: e.form.slabs.map((s, k) => (k === i ? { ...s, [name]: value } : s)) } }));
    setProblems([]);
  };
  const addSlab = () => setEditing((e) => ({ ...e, form: { ...e.form, slabs: [...e.form.slabs, emptySlab()] } }));
  const dropSlab = () => {
    setEditing((e) => ({ ...e, form: { ...e.form, slabs: e.form.slabs.slice(0, -1) } }));
    setProblems([]);
  };

  async function save(e) {
    e.preventDefault();
    const checked = checkRuleForm(editing.form);
    if (!checked.ok) {
      setProblems(checked.problems);
      return;
    }
    setBusy(true);
    setMessage(null);
    const created = editing.id === null;
    const res = created
      ? await apiSend('POST', '/admin/pricing/rules', checked.body)
      : await apiSend('PATCH', `/admin/pricing/rules/${encodeURIComponent(editing.id)}`, checked.body, {
          ifMatch: quoted(editing.version),
        });
    setBusy(false);
    if (res.ok) {
      setMessage({ good: true, text: created ? t.prc_created : editing.endOnly ? t.prc_end_changed : t.prc_updated });
      setEditing(null);
      await load(null);
      return;
    }
    if (res.status === 422 && res.errors?.length > 0) {
      setProblems(ruleServerProblems(res.errors));
      return;
    }
    setMessage({ good: false, text: failureText(t, res), stale: res.status === 412 || res.status === 428 });
  }

  // ------------------------------------------------------------ publish
  function beginPublish(row) {
    setMessage(null);
    setBlocked([]);
    setEditing(null);
    setPublishing({ row, note: '' });
  }
  function publish(e) {
    e.preventDefault();
    const row = publishing.row;
    const text = publishing.note.trim();
    setBusy(true);
    setMessage(null);
    setBlocked([]);
    guard(
      () =>
        apiSend(
          'POST',
          `/admin/pricing/rules/${encodeURIComponent(row.id)}/publish`,
          { publishNow: true, ...(text ? { reason: text } : {}) },
          { ifMatch: quoted(row.version) },
        ),
      async (res) => {
        setBusy(false);
        if (res.ok) {
          setMessage({ good: true, text: t.prc_published });
          setPublishing(null);
          await load(null);
          return;
        }
        if (res.status === 409 && res.code === 'PUBLISH_BLOCKED') {
          setBlocked((res.errors ?? []).map((x) => x.message));
          setMessage({ good: false, text: t.prc_blocked });
          return;
        }
        setMessage({
          good: false,
          text: res.code === 'STEP_UP_CANCELLED' ? t.cf_cancelled : failureText(t, res),
          stale: res.status === 412 || res.status === 428,
        });
      },
    );
  }

  // ------------------------------------------------------------ what the form offers, from the product that was picked
  const form = editing?.form;
  const product = editing?.product;
  const variants = (product?.variants ?? []).filter((v) => v.isActive !== false);
  const types = CUSTOMER_TYPES.filter((c) => product?.serviceability?.customerTypes?.includes(c));
  const pinIds = product?.serviceability?.pinCodeIds ?? [];
  const classChoices = lookups.classes.filter((c) => c.status === 'ACTIVE' || c.id === form?.pricingClassId);
  const productChoices = lookups.products.filter((p) => p.status !== 'ARCHIVED' || p.id === form?.productId);
  const slabBoxes = (form?.slabs ?? []).flatMap((_, i) => [`slab${i}min`, `slab${i}max`, `slab${i}price`]);

  return (
    <section aria-labelledby="prc-h">
      <PricingNav lang={lang} current="rules" />
      <h1 id="prc-h">{t.prc_title}</h1>
      <p>{t.prc_intro}</p>
      {lookups.truncated && <p className="table-note">{fill(t.prc_lookup_note, { n: LOOKUP_PAGE * LOOKUP_PAGES })}</p>}

      <div className="filters">
        <label>
          {t.prc_f_product}
          <select value={filters.productId} onChange={filter('productId')}>
            <option value="">{t.prc_f_any}</option>
            {lookups.products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.sku} · {textIn(p.name, lang)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t.prc_f_type}
          <select value={filters.customerType} onChange={filter('customerType')}>
            <option value="">{t.prc_f_any}</option>
            {CUSTOMER_TYPES.map((c) => (
              <option key={c} value={c}>
                {t[`ctype_${c}`]}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t.prc_f_pin}
          <select value={filters.pinCodeId} onChange={filter('pinCodeId')}>
            <option value="">{t.prc_f_any}</option>
            {lookups.pins.map((p) => (
              <option key={p.id} value={p.id}>
                {p.code}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t.prc_f_class}
          <select value={filters.pricingClassId} onChange={filter('pricingClassId')}>
            <option value="">{t.prc_f_any}</option>
            {lookups.classes.map((c) => (
              <option key={c.id} value={c.id}>
                {textIn(c.name, lang)}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div ref={note} tabIndex={-1} role={message?.good ? 'status' : 'alert'} hidden={!message}>
        {message && <p className={message.good ? '' : 'form-error'}>{message.text}</p>}
        {blocked.length > 0 && (
          <ul className="reasons">
            {blocked.map((r) => (
              <li key={r}>{t[`prc_problem_${r}`] ?? r}</li>
            ))}
          </ul>
        )}
        {message?.stale && (
          <button
            type="button"
            className="button--secondary"
            onClick={() => {
              setEditing(null);
              setPublishing(null);
              setMessage(null);
              load(null);
            }}
          >
            {t.cf_reload}
          </button>
        )}
      </div>
      {stepUp}
      {state === 'ready' && canCreate && !editing && !publishing && (
        <div className="actions">
          <button type="button" onClick={() => openForm(null)}>
            {t.prc_new}
          </button>
        </div>
      )}

      {editing && (
        <form className="panel" onSubmit={save} noValidate>
          <h2 ref={panel} tabIndex={-1}>
            {editing.id === null ? t.prc_new_title : editing.endOnly ? t.prc_end_title : t.prc_edit_title}
          </h2>

          {editing.endOnly ? (
            <>
              <p>{t.prc_end_help}</p>
              <dl className="facts">
                <div className="fact">
                  <dt>{t.prc_f_product}</dt>
                  <dd>{productName(form.productId)}</dd>
                </div>
                <div className="fact">
                  <dt>{t.prc_f_type}</dt>
                  <dd>{t[`ctype_${form.customerType}`] ?? form.customerType}</dd>
                </div>
                <div className="fact">
                  <dt>{t.prc_f_pin}</dt>
                  <dd>{pinName(form.pinCodeId)}</dd>
                </div>
                <div className="fact">
                  <dt>{t.prc_col_rate}</dt>
                  <dd>{rateText(t, rows.find((r) => r.id === editing.id) ?? {}, lang)}</dd>
                </div>
              </dl>
              <div className="form-grid form-grid--2">
                <Field id="pr-to" label={t.prc_f_to} hint={t.prc_time_hint} problems={forField(problems, 'to')} t={t}>
                  {(a) => <input {...a} type="datetime-local" value={form.to} onChange={(e) => setField('to', e.target.value)} />}
                </Field>
              </div>
            </>
          ) : (
            <>
              <div className="form-grid form-grid--2">
                <Field id="pr-product" label={t.prc_f_product} problems={forField(problems, 'productId')} t={t}>
                  {(a) => (
                    <select {...a} value={form.productId} onChange={(e) => chooseProduct(e.target.value)}>
                      <option value="">{t.prc_f_choose}</option>
                      {productChoices.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.sku} · {textIn(p.name, lang)}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
                <div className="field">
                  <label htmlFor="pr-unit">{t.prc_f_unit}</label>
                  <p id="pr-unit-hint" className="hint">
                    {t.prc_f_unit_hint}
                  </p>
                  <input id="pr-unit" type="text" value={form.unitCode} disabled aria-describedby="pr-unit-hint" />
                  {forField(problems, 'unitCode').map((p) => (
                    <p key={p.reason} role="alert" className="form-error">
                      {t[`cf_r_${p.reason}`] ?? p.reason}
                    </p>
                  ))}
                </div>
              </div>
              {editing.productState === 'loading' && <p role="status">{t.prc_loading_product}</p>}
              {editing.productState === 'failed' && (
                <p role="alert" className="form-error">
                  {t.prc_product_failed}
                </p>
              )}
              {editing.productState === 'ready' && (
                <>
                  <p className="table-note">
                    {product.gstRateBps === undefined || product.gstRateBps === null
                      ? t.prc_gst_missing
                      : fill(t.prc_gst_set, { rate: bpsToPercent(product.gstRateBps) })}
                  </p>
                  {types.length === 0 && <p className="form-error">{t.prc_no_types}</p>}
                  {pinIds.length === 0 && <p className="form-error">{t.prc_no_pins}</p>}
                  <div className="form-grid form-grid--2">
                    <Field id="pr-type" label={t.prc_f_type} problems={forField(problems, 'customerType')} t={t}>
                      {(a) => (
                        <select {...a} value={form.customerType} onChange={(e) => setField('customerType', e.target.value)}>
                          <option value="">{t.prc_f_choose}</option>
                          {types.map((c) => (
                            <option key={c} value={c}>
                              {t[`ctype_${c}`]}
                            </option>
                          ))}
                        </select>
                      )}
                    </Field>
                    <Field id="pr-pin" label={t.prc_f_pin} problems={forField(problems, 'pinCodeId')} t={t}>
                      {(a) => (
                        <select {...a} value={form.pinCodeId} onChange={(e) => setField('pinCodeId', e.target.value)}>
                          <option value="">{t.prc_f_choose}</option>
                          {pinIds.map((id) => (
                            <option key={id} value={id}>
                              {pinName(id)}
                            </option>
                          ))}
                        </select>
                      )}
                    </Field>
                    <Field id="pr-variant" label={t.prc_f_variant} problems={forField(problems, 'variantId')} t={t}>
                      {(a) => (
                        <select {...a} value={form.variantId} onChange={(e) => setField('variantId', e.target.value)}>
                          <option value="">{t.prc_f_variant_none}</option>
                          {variants.map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.code} · {textIn(v.name, lang)}
                            </option>
                          ))}
                        </select>
                      )}
                    </Field>
                    <Field id="pr-class" label={t.prc_f_class} problems={forField(problems, 'pricingClassId')} t={t}>
                      {(a) => (
                        <select {...a} value={form.pricingClassId} onChange={(e) => setField('pricingClassId', e.target.value)}>
                          <option value="">{t.prc_f_class_none}</option>
                          {classChoices.map((c) => (
                            <option key={c.id} value={c.id}>
                              {textIn(c.name, lang)}
                            </option>
                          ))}
                        </select>
                      )}
                    </Field>
                  </div>
                </>
              )}

              <fieldset>
                <legend>{t.prc_f_mode}</legend>
                {['FLAT', 'SLABS'].map((m) => (
                  <label key={m} className="check">
                    <input type="radio" name="pr-mode" value={m} checked={form.mode === m} onChange={() => setField('mode', m)} />
                    {t[`prc_mode_${m}`]}
                  </label>
                ))}
              </fieldset>

              {form.mode === 'FLAT' ? (
                <div className="form-grid form-grid--2">
                  <Field id="pr-price" label={t.prc_f_price} hint={t.prc_f_price_hint} problems={forField(problems, 'price')} t={t}>
                    {(a) => (
                      <input
                        {...a}
                        type="text"
                        inputMode="decimal"
                        maxLength={10}
                        value={form.price}
                        onChange={(e) => setField('price', e.target.value)}
                      />
                    )}
                  </Field>
                </div>
              ) : (
                <>
                  {forField(problems, 'slabs').map((p) => (
                    <p key={p.reason} role="alert" className="form-error">
                      {t[`cf_r_${p.reason}`] ?? p.reason}
                    </p>
                  ))}
                  {form.slabs.map((s, i) => (
                    <fieldset key={i}>
                      <legend>{fill(t.prc_band_n, { n: i + 1 })}</legend>
                      <div className="form-grid form-grid--2">
                        <Field id={`pr-b${i}-min`} label={t.prc_f_min} problems={forField(problems, `slab${i}min`)} t={t}>
                          {(a) => (
                            <input
                              {...a}
                              type="text"
                              inputMode="decimal"
                              maxLength={20}
                              value={s.min}
                              onChange={(e) => setSlab(i, 'min', e.target.value)}
                            />
                          )}
                        </Field>
                        <Field id={`pr-b${i}-max`} label={t.prc_f_max} problems={forField(problems, `slab${i}max`)} t={t}>
                          {(a) => (
                            <input
                              {...a}
                              type="text"
                              inputMode="decimal"
                              maxLength={20}
                              value={s.max}
                              onChange={(e) => setSlab(i, 'max', e.target.value)}
                            />
                          )}
                        </Field>
                        <Field
                          id={`pr-b${i}-price`}
                          label={t.prc_f_bprice}
                          hint={i === 0 ? t.prc_f_price_hint : undefined}
                          problems={forField(problems, `slab${i}price`)}
                          t={t}
                        >
                          {(a) => (
                            <input
                              {...a}
                              type="text"
                              inputMode="decimal"
                              maxLength={10}
                              value={s.price}
                              onChange={(e) => setSlab(i, 'price', e.target.value)}
                            />
                          )}
                        </Field>
                      </div>
                    </fieldset>
                  ))}
                  <div className="actions">
                    <button type="button" className="button--secondary" onClick={addSlab} disabled={form.slabs.length >= MAX_SLABS}>
                      {t.prc_band_add}
                    </button>
                    <button type="button" className="button--secondary" onClick={dropSlab} disabled={form.slabs.length <= 1}>
                      {t.prc_band_remove}
                    </button>
                  </div>
                </>
              )}

              <div className="form-grid form-grid--2">
                <Field id="pr-from" label={t.prc_f_from} hint={t.prc_time_hint} problems={forField(problems, 'from')} t={t}>
                  {(a) => <input {...a} type="datetime-local" value={form.from} onChange={(e) => setField('from', e.target.value)} />}
                </Field>
                <Field id="pr-to" label={t.prc_f_to} problems={forField(problems, 'to')} t={t}>
                  {(a) => <input {...a} type="datetime-local" value={form.to} onChange={(e) => setField('to', e.target.value)} />}
                </Field>
              </div>
            </>
          )}

          <FormProblems t={t} problems={problems} boxes={[...BOXES, ...slabBoxes]} />
          <div className="actions">
            <button
              type="submit"
              disabled={busy || editing.productState === 'loading'}
              aria-disabled={busy || editing.productState === 'loading'}
            >
              {busy ? t.cf_saving : t.cf_save}
            </button>
            <button type="button" className="button--secondary" onClick={() => setEditing(null)}>
              {t.cf_cancel}
            </button>
          </div>
        </form>
      )}

      {publishing && (
        <form className="panel" onSubmit={publish} noValidate>
          <h2 ref={panel} tabIndex={-1}>
            {t.prc_publish_title}
          </h2>
          <p>{t.prc_publish_help}</p>
          <dl className="facts">
            <div className="fact">
              <dt>{t.prc_f_product}</dt>
              <dd>{productName(publishing.row.productId)}</dd>
            </div>
            <div className="fact">
              <dt>{t.prc_f_type}</dt>
              <dd>{t[`ctype_${publishing.row.customerType}`] ?? publishing.row.customerType}</dd>
            </div>
            <div className="fact">
              <dt>{t.prc_f_pin}</dt>
              <dd>{pinName(publishing.row.pinCodeId)}</dd>
            </div>
            <div className="fact">
              <dt>{t.prc_col_rate}</dt>
              <dd>{rateText(t, publishing.row, lang)}</dd>
            </div>
            <div className="fact">
              <dt>{t.prc_col_window}</dt>
              <dd>{windowText(t, publishing.row, lang)}</dd>
            </div>
          </dl>
          <label>
            {t.prc_publish_note}
            <textarea
              rows={3}
              maxLength={500}
              value={publishing.note}
              onChange={(e) => setPublishing((p) => ({ ...p, note: e.target.value }))}
            />
          </label>
          <div className="actions">
            <button type="submit" disabled={busy} aria-disabled={busy}>
              {t.prc_publish_confirm}
            </button>
            <button type="button" className="button--secondary" onClick={() => setPublishing(null)} disabled={busy}>
              {t.cf_cancel}
            </button>
          </div>
        </form>
      )}

      <p role="status" aria-live="polite" className="table-note">
        {state === 'loading' && t.users_loading}
        {state === 'ready' && rows.length === 0 && t.prc_none}
        {state === 'ready' && rows.length > 0 && `${t.users_showing}: ${rows.length}`}
      </p>
      {state === 'denied' && (
        <p role="alert" className="form-error">
          {t.cf_no_access}
        </p>
      )}
      {state === 'badFilter' && (
        <p role="alert" className="form-error">
          {t.cf_invalid}
        </p>
      )}
      {state === 'failed' && (
        <p role="alert" className="form-error">
          {t.cf_load_failed}
        </p>
      )}
      {state === 'ready' && rows.length > 0 && (
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t.prc_title}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t.prc_col_product}</th>
                <th scope="col">{t.prc_col_type}</th>
                <th scope="col">{t.prc_col_pin}</th>
                <th scope="col">{t.prc_col_class}</th>
                <th scope="col">{t.prc_col_rate}</th>
                <th scope="col">{t.prc_col_window}</th>
                <th scope="col">{t.prc_col_status}</th>
                {(canWrite || canDecide) && <th scope="col">{t.prc_col_actions}</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <th scope="row">
                    {productName(r.productId)}
                    {r.variantId && <span className="table-note"> · {t.prc_variant_mark}</span>}
                  </th>
                  <td>{t[`ctype_${r.customerType}`] ?? r.customerType}</td>
                  <td>{pinName(r.pinCodeId)}</td>
                  <td>
                    {r.pricingClassId ? (classOf(r.pricingClassId) ? textIn(classOf(r.pricingClassId).name, lang) : r.pricingClassId) : '-'}
                  </td>
                  <td>{rateText(t, r, lang)}</td>
                  <td>{windowText(t, r, lang)}</td>
                  <td>{t[`prc_status_${r.status}`] ?? r.status}</td>
                  {(canWrite || canDecide) && (
                    <td>
                      {canWrite && r.status === 'DRAFT' && (
                        <button type="button" className="button--secondary" onClick={() => openForm(r)} disabled={busy}>
                          {t.prc_edit}
                        </button>
                      )}
                      {canWrite && (r.status === 'SCHEDULED' || r.status === 'ACTIVE') && (
                        <button type="button" className="button--secondary" onClick={() => openForm(r)} disabled={busy}>
                          {t.prc_end}
                        </button>
                      )}
                      {canDecide && r.status === 'DRAFT' && (
                        <button type="button" onClick={() => beginPublish(r)} disabled={busy}>
                          {t.prc_publish}
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {next && (
        <div className="actions">
          <button type="button" className="button--secondary" onClick={() => load(next)}>
            {t.cf_load_more}
          </button>
        </div>
      )}
    </section>
  );
}
