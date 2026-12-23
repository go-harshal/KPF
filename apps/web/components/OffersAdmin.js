'use client';
// Offers and coupons (screen A11): the list with filters, create and edit a draft, publish, change the end time of a published offer,
// and give an offer to customers (OfferAssignments). A new offer is a DRAFT and may stay incomplete; publishing lists everything that is
// still missing (dates, both caps, a maximum discount, a code, a stacking rule, an audience). After publishing only the end time can
// change, and there is no pause or delete in the contract: to stop an offer, set its end to now. Every change carries the version read
// with the list (If-Match). Nothing is filled in for the person.
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, apiSend, query } from '../lib/api-client.js';
import { quoted } from '../lib/catalogue-form.js';
import { audienceText, limitsText, statusText, validityText, valueText } from '../lib/coupon-display.js';
import { COUPON_TYPES, checkCouponForm, couponServerProblems, couponToForm, couponWithNewEnd, emptyCoupon } from '../lib/coupon-form.js';
import { scheduleIso } from '../lib/content-rules.js';
import { messages } from '../lib/i18n.js';
import { loadAll } from '../lib/lookups.js';
import { Field, failureText, forField, reasonText } from './CatalogueUi.js';
import OfferAssignments from './OfferAssignments.js';
import OfferForm from './OfferForm.js';

const PAGE = 25;
const STATUS_FILTERS = ['DRAFT', 'PUBLISHED', 'EXPIRED'];

export default function OffersAdmin({
  lang,
  canCreate = false,
  canWrite = false,
  canAssign = false,
  canRevoke = false,
  oneAtATime = false,
}) {
  const t = messages[lang];
  const [filters, setFilters] = useState({ type: '', status: '' });
  const [rows, setRows] = useState([]);
  const [next, setNext] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | denied | badFilter | failed
  const [editing, setEditing] = useState(null); // { id|null, version, endOnly, form, row }
  const [problems, setProblems] = useState([]);
  const [publishing, setPublishing] = useState(null); // { row, note }
  const [blocked, setBlocked] = useState([]);
  const [assigning, setAssigning] = useState(null); // the coupon
  const [message, setMessage] = useState(null); // { good, text, stale }
  const [busy, setBusy] = useState(false);
  const [lookups, setLookups] = useState({
    state: 'idle',
    products: [],
    categories: [],
    districts: [],
    pins: [],
    customers: [],
    truncated: false,
  });
  const latest = useRef(0);
  const note = useRef(null);
  const panel = useRef(null);

  const load = useCallback(
    async (cursor) => {
      const ticket = ++latest.current;
      const res = await apiGet(`/admin/coupons${query({ ...filters, limit: PAGE, cursor })}`);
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

  // The long lists (products, PIN codes, customers) are read only when a form or the assignment panel is opened, once.
  const needLookups = useCallback(async () => {
    if (lookups.state !== 'idle') return;
    setLookups((l) => ({ ...l, state: 'loading' }));
    const [products, categories, districts, pins, customers] = await Promise.all([
      canWrite || canCreate ? loadAll('/admin/catalogue/products', {}) : { items: [], truncated: false },
      canWrite || canCreate ? loadAll('/admin/catalogue/categories', {}) : { items: [], truncated: false },
      canWrite || canCreate ? loadAll('/admin/geo/nodes', { level: 'DISTRICT' }) : { items: [], truncated: false },
      canWrite || canCreate ? loadAll('/admin/geo/nodes', { level: 'PIN_CODE' }) : { items: [], truncated: false },
      loadAll('/admin/customers', {}),
    ]);
    setLookups({
      state: 'ready',
      products: products.items,
      categories: categories.items,
      districts: districts.items,
      pins: pins.items,
      customers: customers.items,
      truncated: products.truncated || categories.truncated || districts.truncated || pins.truncated || customers.truncated,
    });
  }, [lookups.state, canWrite, canCreate]);

  const filter = (name) => (e) => {
    setState('loading');
    setRows([]);
    setNext(null);
    setFilters((f) => ({ ...f, [name]: e.target.value }));
  };

  // ------------------------------------------------------------ the form
  function openForm(row) {
    setMessage(null);
    setBlocked([]);
    setProblems([]);
    setPublishing(null);
    setAssigning(null);
    needLookups();
    setEditing(
      row === null
        ? { id: null, version: null, endOnly: false, form: emptyCoupon(), row: null }
        : { id: row.id, version: row.version, endOnly: row.status === 'PUBLISHED', form: couponToForm(row), row },
    );
  }
  const setField = (name, value) => {
    setEditing((e) => ({ ...e, form: { ...e.form, [name]: value } }));
    setProblems([]);
  };

  async function save(e) {
    e.preventDefault();
    let checked;
    if (editing.endOnly) {
      const until = editing.form.until.trim();
      if (until === '' || !scheduleIso(until)) {
        setProblems([{ field: 'until', reason: 'DATE_NOT_VALID' }]);
        return;
      }
      if (editing.row.validFrom && new Date(scheduleIso(until)) <= new Date(editing.row.validFrom)) {
        setProblems([{ field: 'until', reason: 'END_BEFORE_START' }]);
        return;
      }
      checked = { ok: true, body: couponWithNewEnd(editing.row, until) };
    } else {
      checked = checkCouponForm(editing.form, editing.row);
    }
    if (!checked.ok) {
      setProblems(checked.problems);
      return;
    }
    setBusy(true);
    setMessage(null);
    const created = editing.id === null;
    const res = created
      ? await apiSend('POST', '/admin/coupons', checked.body)
      : await apiSend('PATCH', `/admin/coupons/${encodeURIComponent(editing.id)}`, checked.body, { ifMatch: quoted(editing.version) });
    setBusy(false);
    if (res.ok) {
      setMessage({ good: true, text: created ? t.off_created : editing.endOnly ? t.off_end_changed : t.off_updated });
      setEditing(null);
      await load(null);
      return;
    }
    if (res.status === 422 && res.errors?.length > 0) {
      setProblems(couponServerProblems(res.errors));
      return;
    }
    if (res.status === 409 && res.code === 'COUPON_CODE_TAKEN') {
      setProblems([{ field: 'code', reason: 'COUPON_CODE_TAKEN' }]);
      return;
    }
    setMessage({ good: false, text: failureText(t, res), stale: res.status === 412 || res.status === 428 });
  }

  // ------------------------------------------------------------ publish
  function beginPublish(row) {
    setMessage(null);
    setBlocked([]);
    setEditing(null);
    setAssigning(null);
    setPublishing({ row, note: '' });
  }
  async function publish(e) {
    e.preventDefault();
    const row = publishing.row;
    const text = publishing.note.trim();
    setBusy(true);
    setMessage(null);
    setBlocked([]);
    const res = await apiSend(
      'POST',
      `/admin/coupons/${encodeURIComponent(row.id)}/publish`,
      { publishNow: true, ...(text ? { reason: text } : {}) },
      { ifMatch: quoted(row.version) },
    );
    setBusy(false);
    if (res.ok) {
      setMessage({ good: true, text: t.off_published });
      setPublishing(null);
      await load(null);
      return;
    }
    if (res.status === 409 && res.code === 'COUPON_NOT_READY') {
      setBlocked((res.errors ?? []).map((x) => x.message));
      setMessage({ good: false, text: t.off_blocked });
      return;
    }
    setMessage({ good: false, text: failureText(t, res), stale: res.status === 412 || res.status === 428 });
  }

  function openAssignments(row) {
    setMessage(null);
    setEditing(null);
    setPublishing(null);
    needLookups();
    setAssigning(row);
  }

  const form = editing?.form;

  return (
    <section aria-labelledby="off-h">
      <h1 id="off-h">{t.off_title}</h1>
      <p>{t.off_intro}</p>

      <div className="filters" role="group" aria-label={t.off_filters}>
        <label>
          {t.off_f_type}
          <select value={filters.type} onChange={filter('type')}>
            <option value="">{t.prc_f_any}</option>
            {COUPON_TYPES.map((c) => (
              <option key={c} value={c}>
                {t[`off_type_${c}`]}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t.off_f_status}
          <select value={filters.status} onChange={filter('status')}>
            <option value="">{t.prc_f_any}</option>
            {STATUS_FILTERS.map((s) => (
              <option key={s} value={s}>
                {t[`off_status_${s}`]}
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
              <li key={r}>{reasonText(t, r)}</li>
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
      {state === 'ready' && canCreate && !editing && !publishing && (
        <div className="actions">
          <button type="button" onClick={() => openForm(null)}>
            {t.off_new}
          </button>
        </div>
      )}

      {editing && (
        <form method="post" className="panel" onSubmit={save} noValidate>
          <h2 ref={panel} tabIndex={-1}>
            {editing.id === null ? t.off_new_title : editing.endOnly ? t.off_end_title : t.off_edit_title}
          </h2>
          {editing.endOnly ? (
            <>
              <p>{t.off_end_help}</p>
              <dl className="facts">
                <div className="fact">
                  <dt>{t.off_col_offer}</dt>
                  <dd>
                    {editing.row.name?.[lang] ?? editing.row.name?.en} {editing.row.code ? `(${editing.row.code})` : ''}
                  </dd>
                </div>
                <div className="fact">
                  <dt>{t.off_col_discount}</dt>
                  <dd>{valueText(t, editing.row, lang)}</dd>
                </div>
                <div className="fact">
                  <dt>{t.off_col_runs}</dt>
                  <dd>{validityText(t, editing.row, lang)}</dd>
                </div>
              </dl>
              <div className="form-grid form-grid--2">
                <Field id="off-until" label={t.offf_until} hint={t.off_end_hint} problems={forField(problems, 'until')} t={t}>
                  {(a) => <input {...a} type="datetime-local" value={form.until} onChange={(e) => setField('until', e.target.value)} />}
                </Field>
              </div>
            </>
          ) : (
            <>
              <p>{t.off_form_help}</p>
              <OfferForm lang={lang} form={form} problems={problems} setField={setField} lookups={lookups} />
            </>
          )}
          <div className="actions">
            <button type="submit" disabled={busy} aria-disabled={busy}>
              {busy ? t.cf_saving : t.cf_save}
            </button>
            <button type="button" className="button--secondary" onClick={() => setEditing(null)}>
              {t.cf_cancel}
            </button>
          </div>
        </form>
      )}

      {publishing && (
        <form method="post" className="panel" onSubmit={publish} noValidate>
          <h2 ref={panel} tabIndex={-1}>
            {t.off_publish_title}
          </h2>
          <p>{t.off_publish_help}</p>
          <dl className="facts">
            <div className="fact">
              <dt>{t.off_col_offer}</dt>
              <dd>
                {publishing.row.name?.[lang] ?? publishing.row.name?.en} {publishing.row.code ? `(${publishing.row.code})` : ''}
              </dd>
            </div>
            <div className="fact">
              <dt>{t.off_col_discount}</dt>
              <dd>{valueText(t, publishing.row, lang)}</dd>
            </div>
            <div className="fact">
              <dt>{t.off_col_audience}</dt>
              <dd>{audienceText(t, publishing.row)}</dd>
            </div>
            <div className="fact">
              <dt>{t.off_col_runs}</dt>
              <dd>{validityText(t, publishing.row, lang)}</dd>
            </div>
            <div className="fact">
              <dt>{t.off_col_limits}</dt>
              <dd>{limitsText(t, publishing.row, lang)}</dd>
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
              {t.off_publish_confirm}
            </button>
            <button type="button" className="button--secondary" onClick={() => setPublishing(null)} disabled={busy}>
              {t.cf_cancel}
            </button>
          </div>
        </form>
      )}

      {assigning && (
        <OfferAssignments
          lang={lang}
          coupon={assigning}
          customers={lookups.customers}
          customersState={lookups.state === 'ready' ? 'ready' : 'loading'}
          customersCut={lookups.truncated}
          canAssign={canAssign}
          canRevoke={canRevoke}
          oneAtATime={oneAtATime}
          onClose={() => setAssigning(null)}
        />
      )}

      <p role="status" aria-live="polite" className="table-note">
        {state === 'loading' && t.users_loading}
        {state === 'ready' && rows.length === 0 && t.off_none}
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
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t.off_title}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t.off_col_offer}</th>
                <th scope="col">{t.off_col_discount}</th>
                <th scope="col">{t.off_col_audience}</th>
                <th scope="col">{t.off_col_runs}</th>
                <th scope="col">{t.off_col_limits}</th>
                <th scope="col">{t.off_col_status}</th>
                <th scope="col">{t.prc_col_actions}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <th scope="row">
                    {r.name?.[lang] ?? r.name?.en}
                    {r.code && <span className="table-note"> · {r.code}</span>}
                    <span className="table-note"> · {t[`off_type_${r.discountType}`] ?? r.discountType}</span>
                  </th>
                  <td>{valueText(t, r, lang)}</td>
                  <td>{audienceText(t, r)}</td>
                  <td>{validityText(t, r, lang)}</td>
                  <td>{limitsText(t, r, lang)}</td>
                  <td>{statusText(t, r)}</td>
                  <td>
                    {canWrite && r.status === 'DRAFT' && (
                      <button type="button" className="button--secondary" onClick={() => openForm(r)} disabled={busy}>
                        {t.off_edit}
                      </button>
                    )}
                    {canWrite && r.status === 'DRAFT' && (
                      <button type="button" onClick={() => beginPublish(r)} disabled={busy}>
                        {t.off_publish}
                      </button>
                    )}
                    {canWrite && r.status === 'PUBLISHED' && (
                      <button type="button" className="button--secondary" onClick={() => openForm(r)} disabled={busy}>
                        {t.off_end}
                      </button>
                    )}
                    {r.status !== 'DRAFT' && (
                      <button type="button" className="button--secondary" onClick={() => openAssignments(r)} disabled={busy}>
                        {t.off_people}
                      </button>
                    )}
                  </td>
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
