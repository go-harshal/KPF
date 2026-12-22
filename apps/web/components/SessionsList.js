'use client';
// Where the signed-in staff member is signed in (PRD 7.2; D-0246). Any other session can be signed out; the one in use is ended with
// the Sign out button, so it has no button here.
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, apiSend, formatWhen, query } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';

const PAGE = 25;

export default function SessionsList({ lang }) {
  const t = messages[lang];
  const [rows, setRows] = useState([]);
  const [next, setNext] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | failed
  const [busy, setBusy] = useState(null); // the session being ended, or 'more'
  const [result, setResult] = useState('');
  const note = useRef(null);

  const load = useCallback(async (cursor) => {
    const res = await apiGet(`/me/sessions${query({ limit: PAGE, cursor })}`);
    if (!res.ok) {
      setState('failed');
      return;
    }
    const items = res.page?.items ?? [];
    setRows((prev) => (cursor ? [...prev, ...items] : items));
    setNext(res.page?.nextCursor ?? null);
    setState('ready');
  }, []);

  useEffect(() => {
    // Fetching once is the point of this effect; the setters run after the answer arrives.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load(null);
  }, [load]);
  useEffect(() => {
    if (result) note.current?.focus();
  }, [result]);

  async function end(id) {
    setBusy(id);
    setResult('');
    const res = await apiSend('DELETE', `/me/sessions/${encodeURIComponent(id)}`, undefined);
    setBusy(null);
    // 404: it had already ended, which is what was asked for.
    if (res.ok || res.status === 404) {
      setRows((prev) => prev.filter((r) => r.id !== id));
      setResult('ended');
    } else setResult('failed');
  }

  const when = (value) => (value ? formatWhen(value, lang) : '-');

  return (
    <section aria-labelledby="sess-h">
      <h1 id="sess-h">{t.sess_title}</h1>
      <p>{t.sess_help}</p>
      {state === 'loading' && <p role="status">{t.users_loading}</p>}
      {state === 'failed' && (
        <p role="alert" className="form-error">
          {t.errDown}
        </p>
      )}
      <p role={result === 'failed' ? 'alert' : 'status'} ref={note} tabIndex={-1} className="table-note">
        {result && t[`sess_msg_${result}`]}
      </p>
      {state === 'ready' && (
        <ul className="address-list">
          {rows.map((s) => (
            <li key={s.id} className="panel">
              <strong>{s.deviceName || t.sess_unknown}</strong>
              {s.current && <> · {t.sess_current}</>}
              <br />
              {[s.platform, s.ipMasked].filter(Boolean).join(' · ')}
              {(s.platform || s.ipMasked) && <br />}
              {t.sess_signedIn}: {when(s.createdAt)}
              {s.lastSeenAt && (
                <>
                  <br />
                  {t.sess_lastUsed}: {when(s.lastSeenAt)}
                </>
              )}
              {!s.current && (
                <div className="actions">
                  <button type="button" className="button--secondary" onClick={() => end(s.id)} disabled={busy !== null}>
                    {busy === s.id ? t.users_loading : t.sess_end}
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {state === 'ready' && next && (
        <button
          type="button"
          className="button--secondary"
          disabled={busy !== null}
          onClick={async () => {
            setBusy('more');
            await load(next);
            setBusy(null);
          }}
        >
          {t.users_more}
        </button>
      )}
    </section>
  );
}
