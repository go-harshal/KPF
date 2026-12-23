'use client';
// Areas and PIN codes (screen A06): the location master, browsed one level at a time (State, District, Taluka, Village or city, PIN
// code). Everyone who may read the master sees the list; Super Admin alone gets Add and Edit (the API checks too). A place never
// moves and never changes its code: Edit changes the names, the status and the order only. The master starts empty (D-0103): the
// owner supplies the places, and nothing here fills one in. A switched-off place that nothing has used can be removed (D-0305). Turning a place off hides what is below it; the API keeps the stored
// status of those places, and turning it on again brings them back.
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, apiSend, query } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';
import GeoDeactivationPreview from './GeoDeactivationPreview.js';
import GeoReactivationReview from './GeoReactivationReview.js';
import useStepUp from './use-step-up.js';

const LEVELS = ['STATE', 'DISTRICT', 'TALUKA', 'VILLAGE_CITY', 'PIN_CODE'];
const PAGE = 50;
const REASONS = new Set([
  'LEVEL_NOT_VALID',
  'CODE_NOT_VALID',
  'PIN_CODE_NOT_VALID',
  'NAME_NOT_VALID',
  'STATUS_NOT_VALID',
  'SORT_ORDER_NOT_VALID',
  'PARENT_NOT_ALLOWED',
  'PARENT_REQUIRED',
  'PARENT_NOT_FOUND',
  'LEVEL_CANNOT_CHANGE',
  'CODE_CANNOT_CHANGE',
  'PARENT_CANNOT_CHANGE',
  'ALSO_DEACTIVATE_NOT_ALLOWED',
  'ALSO_DEACTIVATE_NOT_APPLICABLE',
  'ALSO_DEACTIVATE_NOT_VALID',
]);
const USES = new Set(['PLACES_BELOW', 'CUSTOMERS', 'RECORDS', 'PRICES', 'PRODUCTS', 'MARKETING', 'ADS', 'COUPONS']);
const blank = { code: '', nameEn: '', nameHi: '', sortOrder: '', status: 'ACTIVE' };

export default function GeographyBrowser({ lang, canWrite = false }) {
  const t = messages[lang];
  const [trail, setTrail] = useState([]); // the places chosen so far, from State downwards
  const [status, setStatus] = useState('');
  const [rows, setRows] = useState([]);
  const [next, setNext] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | denied | failed
  const [busyMore, setBusyMore] = useState(false);
  const [form, setForm] = useState(null); // null | { kind: 'create' } | { kind: 'edit', node }
  const [fields, setFields] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const [problems, setProblems] = useState([]);
  const { guard, panel: stepUpPanel } = useStepUp(lang);
  const [backIds, setBackIds] = useState([]); // customers ticked to be reactivated when the place is switched back on (D-0214)
  const [backReason, setBackReason] = useState('');
  const [alsoIds, setAlsoIds] = useState([]); // kept customers the Super Admin ticked to be deactivated with the place (D-0213)
  const [removing, setRemoving] = useState(null); // the place about to be removed (D-0305)
  const [removeReason, setRemoveReason] = useState('');
  const removePanel = useRef(null);
  const latest = useRef(0);
  const heading = useRef(null);
  const panel = useRef(null);
  const note = useRef(null);

  const level = LEVELS[trail.length]; // the level being listed
  const parent = trail[trail.length - 1] ?? null;
  const placeName = (n) => n.name?.[lang] || n.name?.en || n.code;

  const load = useCallback(
    async (cursor) => {
      const ticket = ++latest.current;
      const res = await apiGet(`/admin/geo/nodes${query({ level, parentId: parent?.id, status, limit: PAGE, cursor })}`);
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
    [level, parent?.id, status],
  );

  useEffect(() => {
    // Fetching when the level or the filter changes is the point of this effect; the setters run after the answer arrives.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load(null);
  }, [load]);
  useEffect(() => {
    if (form) panel.current?.focus();
  }, [form]);
  useEffect(() => {
    if (result) note.current?.focus();
  }, [result]);
  useEffect(() => {
    if (removing) removePanel.current?.focus();
  }, [removing]);

  const reset = () => {
    setState('loading');
    setRows([]);
    setNext(null);
    setForm(null);
    setRemoving(null);
    setResult('');
    setProblems([]);
  };
  function goTo(nextTrail) {
    reset();
    setTrail(nextTrail);
    setTimeout(() => heading.current?.focus(), 0);
  }
  async function more() {
    setBusyMore(true);
    await load(next);
    setBusyMore(false);
  }

  function openRemove(node) {
    setForm(null);
    setProblems([]);
    setResult('');
    setRemoveReason('');
    setRemoving(node);
  }
  async function remove(e) {
    e.preventDefault();
    if (removeReason.trim().length < 5) return setResult('removeReason');
    setBusy(true);
    setProblems([]);
    const send = () =>
      apiSend('POST', `/admin/geo/nodes/${encodeURIComponent(removing.id)}/remove`, {
        expectedVersion: removing.version,
        reason: removeReason.trim(),
        confirmed: true,
      });
    await guard(send, async (res) => {
      if (res.ok) {
        await load(null);
        setRemoving(null);
        setResult('removed');
      } else if (res.status === 409 && res.code === 'GEO_PLACE_IN_USE') {
        setProblems((res.errors ?? []).map((x) => x.message).filter((m) => USES.has(m)));
        setResult('inUse');
      } else if (res.status === 409 && res.code === 'GEO_PLACE_STILL_ACTIVE') setResult('stillOn');
      else if (res.code === 'STEP_UP_CANCELLED') setResult('removeCancelled');
      else if (res.status === 412) setResult('stale');
      else if (res.status === 403) setResult('denied');
      else if (res.status === 404) setResult('gone');
      else setResult('failed');
      setBusy(false);
    });
  }

  function openCreate() {
    setRemoving(null);
    setFields(blank);
    setProblems([]);
    setResult('');
    setAlsoIds([]);
    setBackIds([]);
    setBackReason('');
    setForm({ kind: 'create' });
  }
  function openEdit(node) {
    setRemoving(null);
    setFields({
      code: node.code,
      nameEn: node.name?.en ?? '',
      nameHi: node.name?.hi ?? '',
      sortOrder: String(node.sortOrder ?? 0),
      status: node.status,
    });
    setProblems([]);
    setResult('');
    setAlsoIds([]);
    setBackIds([]);
    setBackReason('');
    setForm({ kind: 'edit', node });
  }
  const edit = (name) => (e) => setFields((f) => ({ ...f, [name]: e.target.value }));

  async function save(e) {
    e.preventDefault();
    const code = fields.code.trim();
    const sort = fields.sortOrder.trim();
    if (!code || !fields.nameEn.trim() || !fields.nameHi.trim()) return setResult('required');
    if (sort !== '' && !(/^\d{1,5}$/.test(sort) && Number(sort) <= 99999)) return setResult('sortInvalid');
    const isEdit = form.kind === 'edit';
    const switchingOn =
      isEdit &&
      form.node.status === 'INACTIVE' &&
      fields.status === 'ACTIVE' &&
      (form.node.level === 'TALUKA' || form.node.level === 'PIN_CODE');
    const bringBack = switchingOn && backIds.length > 0;
    if (bringBack && backReason.trim().length < 3) return setResult('backReason');
    const body = {
      level: isEdit ? form.node.level : level,
      code,
      name: { en: fields.nameEn.trim(), hi: fields.nameHi.trim() },
      parentId: isEdit ? (form.node.parentId ?? null) : (parent?.id ?? null),
      status: fields.status,
      ...(sort !== '' ? { sortOrder: Number(sort) } : {}),
      ...(isEdit && alsoIds.length > 0 && fields.status === 'INACTIVE' ? { alsoDeactivateCustomerIds: alsoIds } : {}),
      // One save: the place goes on and the ticked customers come back together, or nothing changes (D-0218).
      ...(bringBack ? { alsoReactivateCustomerIds: backIds, alsoReactivateReason: backReason.trim() } : {}),
    };
    setBusy(true);
    setProblems([]);
    const send = () =>
      isEdit
        ? apiSend('PATCH', `/admin/geo/nodes/${encodeURIComponent(form.node.id)}`, body, { ifMatch: `"${form.node.version}"` })
        : apiSend('POST', '/admin/geo/nodes', body);
    const finish = async (res) => {
      if (res.ok) {
        await load(null); // show the list as the server holds it before saying so
        setForm(null);
        setResult(bringBack ? 'savedBack' : isEdit ? 'saved' : 'created');
      } else if (res.code === 'STEP_UP_CANCELLED') setResult('backCancelled');
      else if (res.status === 422 && bringBack && (res.errors ?? []).some((x) => x.message === 'REACTIVATE_NOT_ALLOWED'))
        setResult('backFailed');
      else if (res.status === 409 && res.code === 'GEO_PLACE_NOT_ACTIVE') setResult('backChainOff');
      else if (res.status === 422) {
        setProblems(res.errors.map((x) => x.message).filter((m) => REASONS.has(m)));
        setResult('invalid');
      } else if (res.status === 409 && res.code === 'GEO_NODE_EXISTS') setResult('exists');
      else if (res.status === 409 && res.code === 'GEO_AREA_HAS_PENDING_ORDERS') setResult('pendingOrders');
      else if (res.status === 412 || res.status === 428) setResult('stale');
      else if (res.status === 403) setResult('denied');
      else if (res.status === 404) setResult('gone');
      else setResult('failed');
      setBusy(false);
    };
    if (bringBack) await guard(send, finish);
    else await finish(await send());
  }

  const good = result === 'saved' || result === 'created' || result === 'savedBack' || result === 'removed';
  const canOpenPlace = (n) => LEVELS.indexOf(n.level) < LEVELS.length - 1;

  return (
    <section aria-labelledby="geo-h">
      <h1 id="geo-h" ref={heading} tabIndex={-1}>
        {t.geo_title}
      </h1>
      <p>{t.geo_intro}</p>
      <nav aria-label={t.geo_trail}>
        <ol className="trail">
          <li>
            {trail.length === 0 ? (
              <span aria-current="location">{t.glevel_STATE_plural}</span>
            ) : (
              <button type="button" className="button--link" onClick={() => goTo([])}>
                {t.glevel_STATE_plural}
              </button>
            )}
          </li>
          {trail.map((n, i) => (
            <li key={n.id}>
              {i === trail.length - 1 ? (
                <span aria-current="location">{placeName(n)}</span>
              ) : (
                <button type="button" className="button--link" onClick={() => goTo(trail.slice(0, i + 1))}>
                  {placeName(n)}
                </button>
              )}
            </li>
          ))}
        </ol>
      </nav>
      <h2>{t[`glevel_${level}_plural`]}</h2>
      <div className="filters">
        <label>
          {t.ord_status}
          <select
            value={status}
            onChange={(e) => {
              reset();
              setStatus(e.target.value);
            }}
          >
            <option value="">{t.users_any}</option>
            <option value="ACTIVE">{t.gstatus_ACTIVE}</option>
            <option value="INACTIVE">{t.gstatus_INACTIVE}</option>
          </select>
        </label>
        {canWrite && !form && (
          <button type="button" onClick={openCreate}>
            {t.geo_add} ({t[`glevel_${level}`]})
          </button>
        )}
      </div>
      <p role="status" aria-live="polite" className="table-note">
        {state === 'loading' && t.users_loading}
        {state === 'ready' && rows.length === 0 && t.geo_empty}
        {state === 'ready' && rows.length > 0 && `${t.users_showing}: ${rows.length}`}
      </p>
      {state === 'denied' && (
        <p role="alert" className="form-error">
          {t.geo_denied}
        </p>
      )}
      {state === 'failed' && (
        <p role="alert" className="form-error">
          {t.errDown}{' '}
          <button type="button" onClick={() => load(null)}>
            {t.retry}
          </button>
        </p>
      )}

      {form && (
        <form method="post" className="panel" onSubmit={save} noValidate>
          <h2 ref={panel} tabIndex={-1}>
            {form.kind === 'create' ? `${t.geo_addTitle}: ${t[`glevel_${level}`]}` : `${t.geo_editTitle}: ${placeName(form.node)}`}
          </h2>
          <p>{form.kind === 'create' ? (parent ? `${t.geo_under} ${placeName(parent)}` : t.geo_underNone) : t.geo_editHelp}</p>
          <label>
            {t.geo_code}
            <input type="text" value={fields.code} onChange={edit('code')} readOnly={form.kind === 'edit'} maxLength={20} />
          </label>
          <p className="table-note">{level === 'PIN_CODE' || form.node?.level === 'PIN_CODE' ? t.geo_codeHelpPin : t.geo_codeHelp}</p>
          <label>
            {t.geo_nameEn}
            <input type="text" value={fields.nameEn} onChange={edit('nameEn')} maxLength={150} />
          </label>
          <label>
            {t.geo_nameHi}
            <input type="text" lang="hi" value={fields.nameHi} onChange={edit('nameHi')} maxLength={150} />
          </label>
          <label>
            {t.geo_sort}
            <input type="text" inputMode="numeric" value={fields.sortOrder} onChange={edit('sortOrder')} maxLength={5} />
          </label>
          <label>
            {t.ord_status}
            <select value={fields.status} onChange={edit('status')}>
              <option value="ACTIVE">{t.gstatus_ACTIVE}</option>
              <option value="INACTIVE">{t.gstatus_INACTIVE}</option>
            </select>
          </label>
          {fields.status === 'INACTIVE' && form.kind === 'edit' && form.node.status === 'ACTIVE' && <p>{t.geo_offHelp}</p>}
          {fields.status === 'INACTIVE' &&
            form.kind === 'edit' &&
            form.node.status === 'ACTIVE' &&
            (form.node.level === 'TALUKA' || form.node.level === 'PIN_CODE') && (
              <GeoDeactivationPreview key={form.node.id} lang={lang} nodeId={form.node.id} chosen={alsoIds} onChange={setAlsoIds} />
            )}
          {fields.status === 'ACTIVE' &&
            form.kind === 'edit' &&
            form.node.status === 'INACTIVE' &&
            (form.node.level === 'TALUKA' || form.node.level === 'PIN_CODE') && (
              <GeoReactivationReview
                key={form.node.id}
                lang={lang}
                nodeId={form.node.id}
                chosen={backIds}
                onChange={setBackIds}
                reason={backReason}
                onReason={setBackReason}
              />
            )}
          <div className="actions">
            <button type="submit" disabled={busy} aria-disabled={busy}>
              {t.geo_save}
            </button>
            <button type="button" className="button--secondary" onClick={() => setForm(null)} disabled={busy}>
              {t.od_cancel}
            </button>
          </div>
        </form>
      )}
      {removing && (
        <form method="post" className="panel" onSubmit={remove} noValidate>
          <h2 ref={removePanel} tabIndex={-1}>
            {t.geo_removeTitle}: {placeName(removing)} ({removing.code})
          </h2>
          <p>{t.geo_removeHelp}</p>
          <label>
            {t.geo_removeReason}
            <textarea value={removeReason} onChange={(e) => setRemoveReason(e.target.value)} rows={2} maxLength={500} />
          </label>
          <div className="actions">
            <button type="submit" disabled={busy} aria-disabled={busy}>
              {t.geo_removeConfirm}
            </button>
            <button type="button" className="button--secondary" onClick={() => setRemoving(null)} disabled={busy}>
              {t.od_cancel}
            </button>
          </div>
        </form>
      )}
      {stepUpPanel}
      <p role={result && !good ? 'alert' : 'status'} ref={note} tabIndex={-1} className={result && !good ? 'form-error' : 'table-note'}>
        {result && t[`geo_msg_${result}`]}
      </p>
      {problems.length > 0 && (
        <ul className="reasons">
          {problems.map((m) => (
            <li key={m}>{t[`geo_problem_${m}`] ?? m}</li>
          ))}
        </ul>
      )}

      {rows.length > 0 && (
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t[`glevel_${level}_plural`]}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t.geo_nameEn}</th>
                <th scope="col">{t.geo_nameHi}</th>
                <th scope="col">{t.geo_code}</th>
                <th scope="col">{t.ord_status}</th>
                <th scope="col">{t.geo_sort}</th>
                <th scope="col">{t.geo_actions}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((n) => (
                <tr key={n.id}>
                  <th scope="row">{n.name?.en}</th>
                  <td lang="hi">{n.name?.hi}</td>
                  <td>{n.code}</td>
                  <td>{t[`gstatus_${n.status}`] ?? n.status}</td>
                  <td>{n.sortOrder ?? 0}</td>
                  <td>
                    <div className="row-actions">
                      {canOpenPlace(n) && (
                        <button type="button" onClick={() => goTo([...trail, n])} aria-label={`${t.geo_open}: ${placeName(n)}`}>
                          {t.geo_open}
                        </button>
                      )}
                      {canWrite && (
                        <button
                          type="button"
                          className="button--secondary"
                          onClick={() => openEdit(n)}
                          aria-label={`${t.geo_edit}: ${placeName(n)}`}
                        >
                          {t.geo_edit}
                        </button>
                      )}
                      {canWrite && n.status === 'INACTIVE' && (
                        <button
                          type="button"
                          className="button--secondary"
                          onClick={() => openRemove(n)}
                          aria-label={`${t.geo_remove}: ${placeName(n)}`}
                        >
                          {t.geo_remove}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {next && (
        <button type="button" onClick={more} disabled={busyMore} aria-disabled={busyMore}>
          {busyMore ? t.users_loading : t.users_more}
        </button>
      )}
    </section>
  );
}
