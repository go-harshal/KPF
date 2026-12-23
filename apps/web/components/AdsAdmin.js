'use client';
// Advertisements (screen A12): the list of banners with a status filter, a details panel with the picture, create and edit a draft,
// publish (or resume), pause, change the end time of a banner that is already published or paused, and archive.
// A banner is shown in the customer app header; a customer sees one banner at a time and the most specific match wins (D-0132).
// A new banner is a DRAFT and needs its picture; publishing lists everything still missing (dates, destination, targets). After publishing
// only the end time can change. Archive is Super Admin only and asks for the authenticator code again. Every change carries the version
// read with the list. Nothing is filled in for the person.
import { useCallback, useEffect, useRef, useState } from 'react';
import { adAudienceText, adDestinationText, adPictureUrl, adScheduleText, adStatusText } from '../lib/ad-display.js';
import { adServerProblems, adToForm, adWithNewEnd, checkAdForm, emptyAd, endOnly } from '../lib/ad-form.js';
import { apiGet, apiSend, query } from '../lib/api-client.js';
import { quoted } from '../lib/catalogue-form.js';
import { scheduleIso } from '../lib/content-rules.js';
import { messages } from '../lib/i18n.js';
import { loadAll } from '../lib/lookups.js';
import AdForm from './AdForm.js';
import AdPreview from './AdPreview.js';
import { Field, failureText, forField, reasonText } from './CatalogueUi.js';
import { textIn } from './ProductsList.js';
import useStepUp from './use-step-up.js';

const PAGE = 25;
const STATUS_FILTERS = ['DRAFT', 'SCHEDULED', 'ACTIVE', 'PAUSED', 'EXPIRED', 'ARCHIVED'];
const RUNNING = ['SCHEDULED', 'ACTIVE'];

export default function AdsAdmin({ lang, canCreate = false, canWrite = false, canArchive = false }) {
  const t = messages[lang];
  const [filters, setFilters] = useState({ status: '' });
  const [rows, setRows] = useState([]);
  const [next, setNext] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | denied | badFilter | failed
  const [editing, setEditing] = useState(null); // { id|null, version, endOnly, form, row }
  const [problems, setProblems] = useState([]);
  const [viewing, setViewing] = useState(null); // the advert whose details are shown
  const [acting, setActing] = useState(null); // { kind: 'publish'|'pause'|'archive', row, note }
  const [blocked, setBlocked] = useState([]);
  const [message, setMessage] = useState(null); // { good, text, stale }
  const [busy, setBusy] = useState(false);
  const [lookups, setLookups] = useState({
    names: 'idle',
    form: 'idle',
    products: [],
    offers: [],
    pins: [],
    customers: [],
    truncated: false,
  });
  const latest = useRef(0);
  const note = useRef(null);
  const panel = useRef(null);
  const { guard, panel: stepUp } = useStepUp(lang);

  const load = useCallback(
    async (cursor) => {
      const ticket = ++latest.current;
      const res = await apiGet(`/admin/ads${query({ ...filters, limit: PAGE, cursor })}`);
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
    if (editing || acting || viewing) panel.current?.focus();
  }, [editing, acting, viewing]);
  useEffect(() => {
    if (message) note.current?.focus();
  }, [message]);

  // Product and offer names (for the destination) are read when details or the form open; PIN codes and customers only for the form.
  const needLookups = useCallback(
    async (forForm) => {
      const wantNames = lookups.names === 'idle';
      const wantForm = forForm && lookups.form === 'idle';
      if (!wantNames && !wantForm) return;
      setLookups((l) => ({ ...l, names: wantNames ? 'loading' : l.names, form: wantForm ? 'loading' : l.form }));
      const empty = { items: [], truncated: false };
      const [products, offers, pins, customers] = await Promise.all([
        wantNames ? loadAll('/admin/catalogue/products', {}) : empty,
        wantNames ? loadAll('/admin/coupons', { status: 'PUBLISHED' }) : empty,
        wantForm ? loadAll('/admin/geo/nodes', { level: 'PIN_CODE' }) : empty,
        wantForm ? loadAll('/admin/customers', {}) : empty,
      ]);
      setLookups((l) => ({
        names: wantNames ? 'ready' : l.names,
        form: wantForm ? 'ready' : l.form,
        products: wantNames ? products.items : l.products,
        offers: wantNames ? offers.items : l.offers,
        pins: wantForm ? pins.items : l.pins,
        customers: wantForm ? customers.items : l.customers,
        truncated: l.truncated || products.truncated || offers.truncated || pins.truncated || customers.truncated,
      }));
    },
    [lookups.names, lookups.form],
  );
  const names = Object.fromEntries([
    ...lookups.products.map((p) => [p.id, textIn(p.name, lang)]),
    ...lookups.offers.map((c) => [c.id, textIn(c.name, lang)]),
  ]);

  const filter = (e) => {
    setState('loading');
    setRows([]);
    setNext(null);
    setFilters({ status: e.target.value });
  };
  const closePanels = () => {
    setMessage(null);
    setBlocked([]);
    setProblems([]);
    setEditing(null);
    setActing(null);
    setViewing(null);
  };

  // ------------------------------------------------------------ the form
  function openForm(row) {
    closePanels();
    needLookups(true);
    setEditing(
      row === null
        ? { id: null, version: null, endOnly: false, form: emptyAd(), row: null }
        : { id: row.id, version: row.version, endOnly: endOnly(row), form: adToForm(row), row },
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
      if (editing.row.startsAt && new Date(scheduleIso(until)) <= new Date(editing.row.startsAt)) {
        setProblems([{ field: 'until', reason: 'END_BEFORE_START' }]);
        return;
      }
      checked = { ok: true, body: adWithNewEnd(editing.row, until) };
    } else {
      checked = checkAdForm(editing.form);
    }
    if (!checked.ok) {
      setProblems(checked.problems);
      return;
    }
    setBusy(true);
    setMessage(null);
    const created = editing.id === null;
    const res = created
      ? await apiSend('POST', '/admin/ads', checked.body)
      : await apiSend('PATCH', `/admin/ads/${encodeURIComponent(editing.id)}`, checked.body, { ifMatch: quoted(editing.version) });
    setBusy(false);
    if (res.ok) {
      setMessage({ good: true, text: created ? t.ad_created : editing.endOnly ? t.ad_end_changed : t.ad_updated });
      setEditing(null);
      await load(null);
      return;
    }
    if (res.status === 422 && res.errors?.length > 0) {
      setProblems(adServerProblems(res.errors));
      return;
    }
    setMessage({ good: false, text: failureText(t, res), stale: res.status === 412 || res.status === 428 });
  }

  // ------------------------------------------------------------ publish, pause, archive
  function beginAct(kind, row) {
    closePanels();
    if (kind === 'publish') needLookups(false);
    setActing({ kind, row, note: '' });
  }
  function act(e) {
    e.preventDefault();
    const { kind, row } = acting;
    const text = acting.note.trim();
    if (text !== '' && (text.length < 3 || text.length > 500)) {
      setProblems([{ field: 'note', reason: 'REASON_LENGTH' }]);
      return;
    }
    setProblems([]);
    setBusy(true);
    setMessage(null);
    setBlocked([]);
    const reason = text ? { reason: text } : {};
    const id = encodeURIComponent(row.id);
    const send = () =>
      kind === 'publish'
        ? apiSend('POST', `/admin/ads/${id}/publish`, reason, { ifMatch: quoted(row.version) })
        : apiSend('POST', `/admin/ads/${id}/${kind}`, { expectedVersion: row.version, ...reason });
    const done = async (res) => {
      setBusy(false);
      if (res.ok) {
        setMessage({ good: true, text: t[`ad_${kind}_done`] });
        setActing(null);
        await load(null);
        return;
      }
      if (res.status === 409 && res.code === 'AD_NOT_READY') {
        setBlocked((res.errors ?? []).map((x) => x.message));
        setMessage({ good: false, text: t.ad_blocked });
        return;
      }
      setMessage({
        good: false,
        text: res.code === 'STEP_UP_CANCELLED' ? t.cf_cancelled : failureText(t, res),
        stale: res.status === 412 || res.status === 428,
      });
    };
    // Archiving (the contract's delete) asks for the authenticator code again; publishing and pausing do not.
    if (kind === 'archive') guard(send, done);
    else send().then(done);
  }

  function openDetails(row) {
    closePanels();
    needLookups(false);
    setViewing(row);
  }

  const form = editing?.form;

  return (
    <section aria-labelledby="ad-h">
      <h1 id="ad-h">{t.ad_title}</h1>
      <p>{t.ad_intro}</p>

      <div className="filters" role="group" aria-label={t.ad_filters}>
        <label>
          {t.off_f_status}
          <select value={filters.status} onChange={filter}>
            <option value="">{t.prc_f_any}</option>
            {STATUS_FILTERS.map((s) => (
              <option key={s} value={s}>
                {t[`ad_status_${s}`]}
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
              closePanels();
              load(null);
            }}
          >
            {t.cf_reload}
          </button>
        )}
      </div>
      {state === 'ready' && canCreate && !editing && !acting && (
        <div className="actions">
          <button type="button" onClick={() => openForm(null)}>
            {t.ad_new}
          </button>
        </div>
      )}

      {editing && (
        <form method="post" className="panel" onSubmit={save} noValidate>
          <h2 ref={panel} tabIndex={-1}>
            {editing.id === null ? t.ad_new_title : editing.endOnly ? t.ad_end_title : t.ad_edit_title}
          </h2>
          {editing.endOnly ? (
            <>
              <p>{t.ad_end_help}</p>
              <dl className="facts">
                <div className="fact">
                  <dt>{t.ad_col_campaign}</dt>
                  <dd>{textIn(editing.row.title, lang)}</dd>
                </div>
                <div className="fact">
                  <dt>{t.ad_col_schedule}</dt>
                  <dd>{adScheduleText(t, editing.row, lang)}</dd>
                </div>
              </dl>
              <div className="form-grid form-grid--2">
                <Field id="ad-until" label={t.adf_until} hint={t.ad_end_hint} problems={forField(problems, 'until')} t={t}>
                  {(a) => <input {...a} type="datetime-local" value={form.until} onChange={(e) => setField('until', e.target.value)} />}
                </Field>
              </div>
            </>
          ) : (
            <>
              <p>{t.ad_form_help}</p>
              <AdForm
                lang={lang}
                form={form}
                problems={problems}
                setField={setField}
                lookups={{
                  products: lookups.products,
                  offers: lookups.offers,
                  pins: lookups.pins,
                  customers: lookups.customers,
                  truncated: lookups.truncated,
                  state: lookups.names === 'ready' && lookups.form === 'ready' ? 'ready' : 'loading',
                }}
              />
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

      {acting && (
        <form method="post" className="panel" onSubmit={act} noValidate>
          <h2 ref={panel} tabIndex={-1}>
            {t[`ad_${acting.kind}_title`]}
          </h2>
          <p>{t[`ad_${acting.kind}_help`]}</p>
          <dl className="facts">
            <div className="fact">
              <dt>{t.ad_col_campaign}</dt>
              <dd>{textIn(acting.row.title, lang)}</dd>
            </div>
            <div className="fact">
              <dt>{t.ad_col_audience}</dt>
              <dd>{adAudienceText(t, acting.row)}</dd>
            </div>
            <div className="fact">
              <dt>{t.ad_col_schedule}</dt>
              <dd>{adScheduleText(t, acting.row, lang)}</dd>
            </div>
            <div className="fact">
              <dt>{t.ad_col_destination}</dt>
              <dd>{adDestinationText(t, acting.row, names)}</dd>
            </div>
          </dl>
          <Field id="ad-note" label={t.prc_publish_note} problems={forField(problems, 'note')} t={t}>
            {(a) => (
              <textarea
                {...a}
                rows={3}
                maxLength={500}
                value={acting.note}
                onChange={(e) => setActing((p) => ({ ...p, note: e.target.value }))}
              />
            )}
          </Field>
          <div className="actions">
            <button type="submit" disabled={busy} aria-disabled={busy}>
              {t[`ad_${acting.kind}_confirm`]}
            </button>
            <button type="button" className="button--secondary" onClick={() => setActing(null)} disabled={busy}>
              {t.cf_cancel}
            </button>
          </div>
        </form>
      )}

      {viewing && (
        <section className="panel" aria-labelledby="ad-view-h">
          <h2 id="ad-view-h" ref={panel} tabIndex={-1}>
            {t.ad_view_title}
          </h2>
          {/* The picture is served by the API through the portal; a plain img is right here (not a build-time image). */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            className="banner-preview"
            src={adPictureUrl(viewing.imageAssetId)}
            alt={`${t.up_preview_alt_plain}: ${textIn(viewing.title, lang)}`}
          />
          <dl className="facts">
            <div className="fact">
              <dt>{t.adf_title_en}</dt>
              <dd>{viewing.title?.en}</dd>
            </div>
            <div className="fact">
              <dt>{t.adf_title_hi}</dt>
              <dd lang="hi">{viewing.title?.hi}</dd>
            </div>
            {viewing.description && (
              <div className="fact">
                <dt>{t.adf_desc_en}</dt>
                <dd>{viewing.description.en}</dd>
              </div>
            )}
            {viewing.description && (
              <div className="fact">
                <dt>{t.adf_desc_hi}</dt>
                <dd lang="hi">{viewing.description.hi}</dd>
              </div>
            )}
            <div className="fact">
              <dt>{t.ad_col_audience}</dt>
              <dd>{adAudienceText(t, viewing)}</dd>
            </div>
            <div className="fact">
              <dt>{t.ad_col_schedule}</dt>
              <dd>{adScheduleText(t, viewing, lang)}</dd>
            </div>
            <div className="fact">
              <dt>{t.ad_col_destination}</dt>
              <dd>
                {textIn(viewing.cta?.label, lang)} → {adDestinationText(t, viewing, names)}
              </dd>
            </div>
            <div className="fact">
              <dt>{t.ad_col_status}</dt>
              <dd>{adStatusText(t, viewing)}</dd>
            </div>
          </dl>
          <AdPreview key={viewing.id} lang={lang} ad={viewing} />
          <div className="actions">
            <button type="button" className="button--secondary" onClick={() => setViewing(null)}>
              {t.ad_close}
            </button>
          </div>
        </section>
      )}

      <p role="status" aria-live="polite" className="table-note">
        {state === 'loading' && t.users_loading}
        {state === 'ready' && rows.length === 0 && t.ad_none}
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
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t.ad_title}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t.ad_col_campaign}</th>
                <th scope="col">{t.ad_col_audience}</th>
                <th scope="col">{t.ad_col_schedule}</th>
                <th scope="col">{t.ad_col_status}</th>
                <th scope="col">{t.prc_col_actions}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <th scope="row">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img className="ad-thumb" src={adPictureUrl(r.imageAssetId)} alt="" loading="lazy" />
                    {textIn(r.title, lang)}
                  </th>
                  <td>{adAudienceText(t, r)}</td>
                  <td>{adScheduleText(t, r, lang)}</td>
                  <td>{adStatusText(t, r)}</td>
                  <td>
                    <button type="button" className="button--secondary" onClick={() => openDetails(r)} disabled={busy}>
                      {t.ad_view}
                    </button>
                    {canWrite && r.status === 'DRAFT' && (
                      <button type="button" className="button--secondary" onClick={() => openForm(r)} disabled={busy}>
                        {t.off_edit}
                      </button>
                    )}
                    {canWrite && ['DRAFT', 'PAUSED'].includes(r.status) && (
                      <button type="button" onClick={() => beginAct('publish', r)} disabled={busy}>
                        {r.status === 'PAUSED' ? t.ad_resume : t.off_publish}
                      </button>
                    )}
                    {canWrite && endOnly(r) && (
                      <button type="button" className="button--secondary" onClick={() => openForm(r)} disabled={busy}>
                        {t.off_end}
                      </button>
                    )}
                    {canWrite && RUNNING.includes(r.status) && (
                      <button type="button" className="button--secondary" onClick={() => beginAct('pause', r)} disabled={busy}>
                        {t.ad_pause}
                      </button>
                    )}
                    {canArchive && r.status !== 'ARCHIVED' && (
                      <button type="button" className="button--secondary" onClick={() => beginAct('archive', r)} disabled={busy}>
                        {t.ad_archive}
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
      {stepUp}
    </section>
  );
}
