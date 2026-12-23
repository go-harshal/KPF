'use client';
// Default pricing class (next to the price rules, screen A10): for a customer type in a PIN code, which pricing class applies when a
// price rule names no class. The list can be narrowed by PIN code and customer type. Setting a default for a pair that has one
// replaces it; "No default" removes it. There is no version on a default: the last save wins, and the API records who changed what.
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, apiSend, formatWhen, query } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';
import { loadAll } from '../lib/lookups.js';
import { CUSTOMER_TYPES } from '../lib/price-form.js';
import { Field, failureText, forField } from './CatalogueUi.js';
import { PricingNav } from './PricingUi.js';
import { textIn } from './ProductsList.js';

const PAGE = 100;
const HEX = /^[0-9a-f]{24}$/;

export default function ClassDefaultsAdmin({ lang, canWrite = false }) {
  const t = messages[lang];
  const [filters, setFilters] = useState({ pinCodeId: '', customerType: '' });
  const [rows, setRows] = useState([]);
  const [next, setNext] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | denied | failed
  const [lookups, setLookups] = useState({ pins: [], classes: [], ready: false, truncated: false });
  const [editing, setEditing] = useState(null); // { pinCodeId, customerType, pricingClassId }
  const [problems, setProblems] = useState([]);
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);
  const latest = useRef(0);
  const note = useRef(null);
  const panel = useRef(null);

  useEffect(() => {
    let live = true;
    (async () => {
      const [pins, classes] = await Promise.all([
        loadAll('/admin/geo/nodes', { level: 'PIN_CODE' }),
        loadAll('/admin/pricing/classes', {}),
      ]);
      if (live) setLookups({ pins: pins.items, classes: classes.items, ready: true, truncated: pins.truncated || classes.truncated });
    })();
    return () => {
      live = false;
    };
  }, []);

  const load = useCallback(
    async (cursor) => {
      const ticket = ++latest.current;
      const res = await apiGet(`/admin/pricing/class-defaults${query({ ...filters, limit: PAGE, cursor })}`);
      if (ticket !== latest.current) return;
      if (!res.ok) {
        setState(res.status === 403 ? 'denied' : 'failed');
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
    if (editing) panel.current?.focus();
  }, [editing]);
  useEffect(() => {
    if (message) note.current?.focus();
  }, [message]);

  const pinName = (id) => lookups.pins.find((p) => p.id === id)?.code ?? id;
  const className = (id) => {
    const c = lookups.classes.find((x) => x.id === id);
    return c ? `${textIn(c.name, lang)} (${c.code})` : id;
  };
  const activeClasses = lookups.classes.filter((c) => c.status === 'ACTIVE');
  const setFilter = (name) => (e) => {
    setState('loading');
    setRows([]);
    setNext(null);
    setFilters((f) => ({ ...f, [name]: e.target.value }));
  };

  function openForm(row) {
    setMessage(null);
    setProblems([]);
    setEditing({
      pinCodeId: row?.pinCodeId ?? '',
      customerType: row?.customerType ?? '',
      pricingClassId: row?.pricingClassId ?? '',
      fixed: Boolean(row),
    });
  }
  const setField = (name, value) => {
    setEditing((e) => ({ ...e, [name]: value }));
    setProblems([]);
  };

  async function save(e) {
    e.preventDefault();
    const found = [];
    if (!HEX.test(editing.pinCodeId)) found.push({ field: 'pinCodeId', reason: 'REQUIRED' });
    if (!CUSTOMER_TYPES.includes(editing.customerType)) found.push({ field: 'customerType', reason: 'REQUIRED' });
    if (found.length > 0) {
      setProblems(found);
      return;
    }
    setBusy(true);
    setMessage(null);
    const body = { pinCodeId: editing.pinCodeId, customerType: editing.customerType };
    // An empty class box means "No default": the class is left out, which removes the default.
    if (editing.pricingClassId !== '') body.pricingClassId = editing.pricingClassId;
    const res = await apiSend('PUT', '/admin/pricing/class-defaults', body);
    setBusy(false);
    if (res.ok) {
      setMessage({ good: true, text: body.pricingClassId ? t.pcd_saved : t.pcd_removed });
      setEditing(null);
      await load(null);
      return;
    }
    if (res.status === 422 && res.errors?.length > 0) {
      setProblems(res.errors.map((x) => ({ field: x.path, reason: x.message })));
      return;
    }
    setMessage({ good: false, text: failureText(t, res) });
  }

  return (
    <section aria-labelledby="pcd-h">
      <h1 id="pcd-h">{t.pcd_title}</h1>
      <PricingNav lang={lang} current="defaults" />
      <p>{t.pcd_intro}</p>

      <div className="filters" role="group" aria-label={t.pcd_filters}>
        <label>
          {t.prc_f_pin}
          <select value={filters.pinCodeId} onChange={setFilter('pinCodeId')}>
            <option value="">{t.prc_f_any}</option>
            {lookups.pins.map((p) => (
              <option key={p.id} value={p.id}>
                {p.code}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t.prc_f_type}
          <select value={filters.customerType} onChange={setFilter('customerType')}>
            <option value="">{t.prc_f_any}</option>
            {CUSTOMER_TYPES.map((c) => (
              <option key={c} value={c}>
                {t[`ctype_${c}`]}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div ref={note} tabIndex={-1} role={message?.good ? 'status' : 'alert'} hidden={!message}>
        {message && <p className={message.good ? '' : 'form-error'}>{message.text}</p>}
      </div>
      {canWrite && !editing && state === 'ready' && lookups.ready && (
        <div className="actions">
          <button type="button" onClick={() => openForm(null)}>
            {t.pcd_set}
          </button>
        </div>
      )}
      {lookups.ready && lookups.pins.length === 0 && <p className="hint">{t.pcd_no_pins}</p>}
      {lookups.truncated && <p className="hint">{t.pcd_cut}</p>}

      {editing && (
        <form method="post" className="panel" onSubmit={save} noValidate>
          <h2 ref={panel} tabIndex={-1}>
            {t.pcd_form_title}
          </h2>
          <p>{t.pcd_form_help}</p>
          <div className="form-grid form-grid--2">
            <Field id="pcd-pin" label={t.prc_f_pin} problems={forField(problems, 'pinCodeId')} t={t}>
              {(a) => (
                <select {...a} value={editing.pinCodeId} disabled={editing.fixed} onChange={(e) => setField('pinCodeId', e.target.value)}>
                  <option value="">{t.prc_f_choose}</option>
                  {lookups.pins.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field id="pcd-type" label={t.prc_f_type} problems={forField(problems, 'customerType')} t={t}>
              {(a) => (
                <select
                  {...a}
                  value={editing.customerType}
                  disabled={editing.fixed}
                  onChange={(e) => setField('customerType', e.target.value)}
                >
                  <option value="">{t.prc_f_choose}</option>
                  {CUSTOMER_TYPES.map((c) => (
                    <option key={c} value={c}>
                      {t[`ctype_${c}`]}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field id="pcd-class" label={t.pcd_class} hint={t.pcd_class_hint} problems={forField(problems, 'pricingClassId')} t={t}>
              {(a) => (
                <select {...a} value={editing.pricingClassId} onChange={(e) => setField('pricingClassId', e.target.value)}>
                  <option value="">{t.pcd_none}</option>
                  {activeClasses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {textIn(c.name, lang)} ({c.code})
                    </option>
                  ))}
                </select>
              )}
            </Field>
          </div>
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

      <p role="status" aria-live="polite" className="table-note">
        {state === 'loading' && t.users_loading}
        {state === 'ready' && rows.length === 0 && t.pcd_none_found}
        {state === 'ready' && rows.length > 0 && `${t.users_showing}: ${rows.length}`}
      </p>
      {state === 'denied' && (
        <p role="alert" className="form-error">
          {t.cf_no_access}
        </p>
      )}
      {state === 'failed' && (
        <p role="alert" className="form-error">
          {t.cf_load_failed}
        </p>
      )}
      {state === 'ready' && rows.length > 0 && (
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t.pcd_title}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t.prc_f_pin}</th>
                <th scope="col">{t.prc_f_type}</th>
                <th scope="col">{t.pcd_class}</th>
                <th scope="col">{t.pcd_updated}</th>
                {canWrite && <th scope="col">{t.prc_col_actions}</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.pinCodeId}:${r.customerType}`}>
                  <th scope="row">{pinName(r.pinCodeId)}</th>
                  <td>{t[`ctype_${r.customerType}`] ?? r.customerType}</td>
                  <td>{className(r.pricingClassId)}</td>
                  <td>{r.updatedAt ? formatWhen(r.updatedAt, lang) : ''}</td>
                  {canWrite && (
                    <td>
                      <button type="button" className="button--secondary" onClick={() => openForm(r)} disabled={busy || Boolean(editing)}>
                        {t.off_edit}
                      </button>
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
