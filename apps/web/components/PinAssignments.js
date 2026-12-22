'use client';
// Marketing PIN codes (screen A07, D-0237): which PIN codes each Marketing user may work in. Super Admin only; the API decides.
// The PIN master is the source of the choices: only places that are switched on can be given.
import { useCallback, useEffect, useState } from 'react';
import { apiGet, apiSend, formatWhen, query } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';
import { assignmentBody, endBody, untilOf } from '../lib/pin-rules.js';

const MAX_PAGES = 20;

// Every item of a paged list, up to a safe number of pages. null when any page fails.
async function all(path, params) {
  const out = [];
  let cursor;
  for (let i = 0; i < MAX_PAGES; i += 1) {
    const res = await apiGet(`${path}${query({ ...params, limit: 100, cursor })}`);
    if (!res.ok) return null;
    out.push(...(res.page?.items ?? []));
    cursor = res.page?.nextCursor;
    if (!cursor) return out;
  }
  return out;
}

export default function PinAssignments({ lang, canWrite = false }) {
  const t = messages[lang];
  const [data, setData] = useState(null); // { users, assignments, pins }
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState(null); // a user id
  const [chosen, setChosen] = useState([]);
  const [until, setUntil] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [problem, setProblem] = useState('');

  const load = useCallback(async () => {
    const [users, assignments, pins] = await Promise.all([
      all('/admin/users', { role: 'MARKETING' }),
      all('/admin/marketing-pin-assignments', {}),
      all('/admin/geo/nodes', { level: 'PIN_CODE', status: 'ACTIVE' }),
    ]);
    if (!users || !assignments || !pins) return setFailed(true);
    setFailed(false);
    setData({ users, assignments, pins });
  }, []);
  useEffect(() => {
    // Loading once is the point of this effect; the setters run after the answers arrive.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const assignmentOf = (userId) => data?.assignments.find((a) => a.marketingUserId === userId) ?? null;

  function open(userId) {
    const existing = assignmentOf(userId);
    const active = new Set(data.pins.map((p) => p.id));
    setEditing(userId);
    setChosen((existing?.pinCodeIds ?? []).filter((id) => active.has(id)));
    setUntil(untilOf(existing));
    setMessage('');
    setProblem('');
  }

  async function send(existing, body) {
    setBusy(true);
    setProblem('');
    setMessage('');
    const res = existing
      ? await apiSend('PATCH', `/admin/marketing-pin-assignments/${existing.id}`, body, { ifMatch: `"${existing.version}"` })
      : await apiSend('POST', '/admin/marketing-pin-assignments', body);
    setBusy(false);
    if (!res.ok) {
      const code = res.errors?.[0]?.message ?? res.code;
      setProblem(t[`pin_err_${code}`] ?? t.errDown);
      if (res.status === 412 || res.status === 409) load();
      return;
    }
    setEditing(null);
    setMessage(t.pin_saved);
    load();
  }

  const toggle = (id) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));

  return (
    <section aria-labelledby="pins-h">
      <h1 id="pins-h">{t.pin_title}</h1>
      <p>{t.pin_intro}</p>
      <p role="status" aria-live="polite" className="table-note">
        {!data && !failed && t.users_loading}
        {message}
      </p>
      {failed && (
        <p role="alert" className="form-error">
          {t.errDown}{' '}
          <button type="button" onClick={load}>
            {t.retry}
          </button>
        </p>
      )}
      {problem && (
        <p role="alert" className="form-error">
          {problem}
        </p>
      )}
      {data && data.users.length === 0 && <p>{t.pin_noUsers}</p>}
      {data && data.pins.length === 0 && <p>{t.pin_noPins}</p>}
      {data?.users.map((u) => {
        const existing = assignmentOf(u.id);
        return (
          <section key={u.id} aria-labelledby={`pin-u-${u.id}`} className="panel">
            <h2 id={`pin-u-${u.id}`}>{u.fullName}</h2>
            <p>
              {u.email} · {t[`status_${u.status}`] ?? u.status}
            </p>
            {existing ? (
              <>
                <p>
                  <strong>{t[`pin_state_${existing.status}`]}</strong> · {t.pin_from} {formatWhen(existing.effectiveFrom, lang)}
                  {existing.effectiveTo ? ` · ${t.pin_to} ${formatWhen(existing.effectiveTo, lang)}` : ` · ${t.pin_noEnd}`}
                </p>
                <p>{existing.pins.map((p) => (p.active ? p.code : `${p.code} (${t.pin_off})`)).join(', ')}</p>
              </>
            ) : (
              <p>{t.pin_none}</p>
            )}
            {canWrite && editing !== u.id && (
              <p>
                <button type="button" onClick={() => open(u.id)} disabled={u.status !== 'ACTIVE' || data.pins.length === 0}>
                  {existing ? t.pin_change : t.pin_assign}
                </button>{' '}
                {existing && existing.status !== 'ENDED' && u.status === 'ACTIVE' && (
                  <button type="button" disabled={busy} onClick={() => send(existing, endBody(existing))}>
                    {t.pin_end}
                  </button>
                )}
              </p>
            )}
            {editing === u.id && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  send(existing, assignmentBody({ userId: u.id, pinIds: chosen, until, existing }));
                }}
              >
                <fieldset>
                  <legend>{t.pin_choose}</legend>
                  {data.pins.map((p) => (
                    <label key={p.id}>
                      <input type="checkbox" checked={chosen.includes(p.id)} onChange={() => toggle(p.id)} /> {p.code}{' '}
                      {p.name?.[lang] || p.name?.en}
                    </label>
                  ))}
                </fieldset>
                <label>
                  {t.pin_until}
                  <input type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
                </label>
                <p>
                  <button type="submit" disabled={busy || chosen.length === 0}>
                    {t.pin_save}
                  </button>{' '}
                  <button type="button" onClick={() => setEditing(null)}>
                    {t.pin_cancel}
                  </button>
                </p>
              </form>
            )}
          </section>
        );
      })}
    </section>
  );
}
