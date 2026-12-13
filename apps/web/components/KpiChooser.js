'use client';
// Choose which KPI cards the dashboard shows and in what order. The server says which cards this role may pick (the catalogue) and
// checks the save; here the person adds, removes and moves cards with buttons (no dragging, so the keyboard works the same way).
import { useEffect, useRef, useState } from 'react';
import { apiGet, apiSend } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';
import { add, currentIds, kpiFailure, move, preferencesBody, remove, sameList } from '../lib/kpi-rules.js';

export default function KpiChooser({ lang, widgets, etag, onSaved }) {
  const t = messages[lang];
  const [open, setOpen] = useState(false);
  const [catalogue, setCatalogue] = useState(null);
  const [ids, setIds] = useState([]);
  const [start, setStart] = useState([]);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [returnFocus, setReturnFocus] = useState(false); // after closing, focus goes back to the button that opened the panel
  const toggleRef = useRef(null);
  const headingRef = useRef(null);
  const shownRef = useRef(null);
  const errorRef = useRef(null);

  const label = (k) => k.label?.[lang] || k.label?.en || k.id;
  const nameOf = (id) => {
    const k = catalogue?.find((x) => x.id === id) ?? widgets?.find((x) => x.id === id);
    return k ? label(k) : id;
  };

  async function openPanel() {
    const now = currentIds(widgets);
    setIds(now);
    setStart(now);
    setNote('');
    setError('');
    setOpen(true);
    const res = await apiGet('/admin/reports/kpi-catalogue');
    if (res.ok) setCatalogue(res.page?.items ?? []);
    else setError(t[`kc_err_${kpiFailure(res.status)}`]);
  }
  useEffect(() => {
    if (open) headingRef.current?.focus();
  }, [open]);
  useEffect(() => {
    if (!open && returnFocus) {
      toggleRef.current?.focus();
      // eslint-disable-next-line react-hooks/set-state-in-effect -- one-shot flag, cleared once focus has moved
      setReturnFocus(false);
    }
  }, [open, returnFocus]);
  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  function close() {
    setOpen(false);
    setCatalogue(null);
    setReturnFocus(true);
  }

  const shift = (index, step) => {
    const next = move(ids, index, step);
    if (next === ids) return;
    setIds(next);
    setNote(
      t.kc_moved
        .replace('{name}', nameOf(ids[index]))
        .replace('{n}', String(index + step + 1))
        .replace('{total}', String(ids.length)),
    );
  };
  const drop = (id) => {
    setIds(remove(ids, id));
    setNote(t.kc_removed.replace('{name}', nameOf(id)));
    shownRef.current?.focus();
  };
  const pick = (id) => {
    setIds(add(ids, id, catalogue ?? []));
    setNote(t.kc_added.replace('{name}', nameOf(id)));
    shownRef.current?.focus();
  };

  async function save() {
    setBusy(true);
    setError('');
    const res = await apiSend('PUT', '/admin/dashboard/preferences', preferencesBody(ids), { ifMatch: etag || undefined });
    setBusy(false);
    if (!res.ok) return setError(t[`kc_err_${kpiFailure(res.status)}`]);
    onSaved(res.data, res.etag);
    close();
  }

  const changed = !sameList(ids, start);
  const unused = (catalogue ?? []).filter((k) => !ids.includes(k.id));

  if (!open)
    return (
      <button type="button" ref={toggleRef} className="button--quiet" onClick={openPanel}>
        {t.kc_open}
      </button>
    );

  return (
    <section aria-labelledby="kc-h" className="kpi-chooser">
      <h2 id="kc-h" tabIndex={-1} ref={headingRef}>
        {t.kc_title}
      </h2>
      <p>{t.kc_help}</p>
      <div ref={errorRef} tabIndex={-1} role="alert" className={error ? 'form-error' : undefined}>
        {error ? <p>{error}</p> : null}
      </div>
      <p role="status" className="hint">
        {note}
      </p>
      {!catalogue && !error && <p>{t.users_loading}</p>}
      {catalogue && (
        <>
          <h3 id="kc-shown" tabIndex={-1} ref={shownRef}>
            {t.kc_shown} ({ids.length})
          </h3>
          {ids.length === 0 ? (
            <p>{t.kc_noneShown}</p>
          ) : (
            <ol aria-labelledby="kc-shown" className="kc-list">
              {ids.map((id, i) => (
                <li key={id}>
                  <span className="kc-name">{nameOf(id)}</span>
                  <button type="button" onClick={() => shift(i, -1)} disabled={i === 0} aria-label={t.kc_up.replace('{name}', nameOf(id))}>
                    {t.kc_upShort}
                  </button>
                  <button
                    type="button"
                    onClick={() => shift(i, 1)}
                    disabled={i === ids.length - 1}
                    aria-label={t.kc_down.replace('{name}', nameOf(id))}
                  >
                    {t.kc_downShort}
                  </button>
                  <button type="button" onClick={() => drop(id)} aria-label={t.kc_remove.replace('{name}', nameOf(id))}>
                    {t.kc_removeShort}
                  </button>
                </li>
              ))}
            </ol>
          )}
          <h3 id="kc-available">
            {t.kc_available} ({unused.length})
          </h3>
          {unused.length === 0 ? (
            <p>{t.kc_noneLeft}</p>
          ) : (
            <ul aria-labelledby="kc-available" className="kc-list">
              {unused.map((k) => (
                <li key={k.id}>
                  <span className="kc-name">
                    {label(k)}
                    {k.description ? <span className="hint"> {k.description}</span> : null}
                  </span>
                  <button type="button" onClick={() => pick(k.id)} aria-label={t.kc_add.replace('{name}', label(k))}>
                    {t.kc_addShort}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <p>
        <button type="button" onClick={save} disabled={busy || !catalogue || !changed} aria-disabled={busy || !catalogue || !changed}>
          {busy ? t.kc_saving : t.kc_save}
        </button>
        <button type="button" className="button--quiet" onClick={close} disabled={busy}>
          {t.kc_cancel}
        </button>
      </p>
    </section>
  );
}
